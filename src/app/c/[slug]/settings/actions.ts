"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { withMessage } from "@/lib/redirect";
import { createClient } from "@/lib/supabase/server";
import { CURRENCIES, TIME_ZONES } from "@/lib/clinic";

// Owner settings. The database checks that only the owner can make these
// changes (and that a doctor can only change their own hours).

function go(path: string, kind: "ok" | "error", message: string): never {
  redirect(withMessage(path, kind, message));
}

const text = (f: FormData, k: string) => String(f.get(k) ?? "").trim();

export async function saveClinic(slug: string, formData: FormData) {
  const supabase = await createClient();
  const back = `/c/${slug}/settings`;
  const { data: clinic } = await supabase.from("clinics").select("id, branding, settings").eq("slug", slug).single();
  if (!clinic) go(back, "error", "Clinic not found.");

  const color = text(formData, "primary_color");
  const logo = text(formData, "logo_url");
  const timezone = text(formData, "timezone");
  if (!/^#[0-9a-fA-F]{6}$/.test(color)) go(back, "error", "Please choose a colour.");
  if (logo && !logo.startsWith("https://")) go(back, "error", "The logo link must start with https://");
  if (!TIME_ZONES.includes(timezone)) go(back, "error", "Please choose a time zone from the list.");
  const currency = text(formData, "currency");
  if (!CURRENCIES.includes(currency)) go(back, "error", "Please choose a currency from the list.");

  const { data, error } = await supabase
    .from("clinics")
    .update({
      name: text(formData, "name"),
      branding: { ...clinic.branding, primary_color: color, logo_url: logo || undefined },
      settings: { ...clinic.settings, timezone, currency, require_staff_2fa: formData.get("require_staff_2fa") === "on" },
    })
    .eq("id", clinic.id)
    .select("id");
  if (error) go(back, "error", error.message);
  if (!data?.length) go(back, "error", "Only the clinic owner can change these settings.");
  revalidatePath(`/c/${slug}`, "layout");
  go(back, "ok", "Settings saved.");
}

export async function addDoctor(slug: string, formData: FormData) {
  const supabase = await createClient();
  const back = `/c/${slug}/settings`;
  const { data: clinic } = await supabase.from("clinics").select("id").eq("slug", slug).single();
  const { data, error } = await supabase
    .from("doctors")
    .insert({
      clinic_id: clinic?.id,
      display_name: text(formData, "display_name"),
      specialty: text(formData, "specialty") || null,
      slot_minutes: Number(formData.get("slot_minutes")) || 30,
      user_id: text(formData, "user_id") || null,
    })
    .select("id")
    .single();
  if (error) go(back, "error", "Could not add the doctor: " + error.message);
  go(`/c/${slug}/settings/doctors/${data.id}`, "ok", "Doctor added. Now set their working hours.");
}

export async function saveDoctor(slug: string, doctorId: string, formData: FormData) {
  const supabase = await createClient();
  const back = `/c/${slug}/settings/doctors/${doctorId}`;
  const { error } = await supabase
    .from("doctors")
    .update({
      display_name: text(formData, "display_name"),
      specialty: text(formData, "specialty") || null,
      slot_minutes: Number(formData.get("slot_minutes")) || 30,
      active: formData.get("active") === "on",
      user_id: text(formData, "user_id") || null,
    })
    .eq("id", doctorId);
  if (error) go(back, "error", error.message);
  revalidatePath(`/c/${slug}`, "layout");
  go(back, "ok", "Doctor details saved.");
}

export async function saveHours(slug: string, doctorId: string, backTo: string, formData: FormData) {
  const supabase = await createClient();
  const hours = [0, 1, 2, 3, 4, 5, 6]
    .filter((d) => formData.get(`open_${d}`) === "on")
    .map((d) => ({ weekday: d, start: text(formData, `start_${d}`), end: text(formData, `end_${d}`) }));
  if (hours.some((h) => !h.start || !h.end)) go(backTo, "error", "Please fill in opening and closing times for each open day.");

  const { error } = await supabase.rpc("set_doctor_hours", { p_doctor: doctorId, p_hours: hours });
  if (error) go(backTo, "error", error.message);
  revalidatePath(`/c/${slug}`, "layout");
  go(backTo, "ok", "Working hours saved.");
}
