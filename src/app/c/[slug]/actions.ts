"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { safeNext, withMessage } from "@/lib/redirect";

// Server Actions for one clinic. Every permission check also happens inside
// the database (RLS and the SQL functions), so these cannot be bypassed.

function go(path: string, kind: "ok" | "error", message: string): never {
  redirect(withMessage(path, kind, message));
}

function friendly(message: string) {
  if (message.includes("no_double_booking")) return "That time was just taken. Please pick another.";
  return message;
}

export async function requestAccess(slug: string, formData: FormData) {
  const supabase = await createClient();
  const { error } = await supabase.rpc("request_clinic_access", {
    p_clinic_slug: slug,
    p_full_name: String(formData.get("full_name") ?? ""),
    p_phone: String(formData.get("phone") ?? ""),
  });
  if (error) go(`/c/${slug}`, "error", friendly(error.message));
  redirect(`/c/${slug}`);
}

export async function decideRequest(slug: string, requestId: string, formData: FormData) {
  const supabase = await createClient();
  const approve = formData.get("decision") === "approve";
  const { error } = await supabase.rpc("decide_access_request", {
    p_request: requestId,
    p_approve: approve,
    p_role: approve ? String(formData.get("role") ?? "") : null,
  });
  if (error) go(`/c/${slug}/team`, "error", error.message);
  revalidatePath(`/c/${slug}`, "layout");
  go(`/c/${slug}/team`, "ok", approve ? "Approved. They can use the system now." : "Request declined.");
}

export async function bookAppointment(slug: string, formData: FormData) {
  const supabase = await createClient();
  const doctor = String(formData.get("doctor") ?? "");
  const day = String(formData.get("date") ?? "");
  const startsAt = String(formData.get("starts_at") ?? "");
  const backTo = `/c/${slug}/book?doctor=${encodeURIComponent(doctor)}&date=${encodeURIComponent(day)}`;
  if (!startsAt) go(backTo, "error", "Please choose a time.");

  let patientId = String(formData.get("patient_id") ?? "");
  const newName = String(formData.get("new_patient_name") ?? "").trim();

  if (newName) {
    // Front desk adding a walk-in patient. RLS only allows staff to do this.
    const { data: clinic } = await supabase.from("clinics").select("id").eq("slug", slug).single();
    const { data, error } = await supabase
      .from("patients")
      .insert({ clinic_id: clinic?.id, full_name: newName, phone: String(formData.get("new_patient_phone") ?? "").trim() || null })
      .select("id")
      .single();
    if (error) go(backTo, "error", "Could not add the patient: " + error.message);
    patientId = data.id;
  }
  if (!patientId) {
    // A patient booking for themself: use their own patient record.
    // (RLS only lets a patient see their own record.)
    const { data: { user } } = await supabase.auth.getUser();
    const { data: own } = await supabase
      .from("patients")
      .select("id, clinic:clinics!inner(slug)")
      .eq("user_id", user?.id ?? "")
      .eq("clinic.slug", slug)
      .maybeSingle();
    patientId = own?.id ?? "";
  }
  if (!patientId) go(backTo, "error", "Please choose a patient.");

  const { error } = await supabase.rpc("book_appointment", {
    p_doctor: doctor,
    p_patient: patientId,
    p_starts_at: startsAt,
    p_reason: String(formData.get("reason") ?? ""),
  });
  if (error) go(backTo, "error", friendly(error.message));
  revalidatePath(`/c/${slug}/dashboard`);
  go(`/c/${slug}/dashboard?date=${encodeURIComponent(day)}`, "ok", "Appointment booked.");
}

export async function setStatus(slug: string, formData: FormData) {
  const supabase = await createClient();
  const back = safeNext(formData.get("back"), `/c/${slug}/dashboard`);
  const { error } = await supabase.rpc("set_appointment_status", {
    p_appointment: String(formData.get("appointment") ?? ""),
    p_status: String(formData.get("status") ?? ""),
  });
  if (error) go(back, "error", friendly(error.message));
  revalidatePath(`/c/${slug}/dashboard`);
  redirect(back);
}

export async function addMember(slug: string, formData: FormData) {
  const supabase = await createClient();
  const { data: clinic } = await supabase.from("clinics").select("id").eq("slug", slug).single();
  const { data: doctorId, error } = await supabase.rpc("add_clinic_member", {
    p_clinic: clinic?.id,
    p_email: String(formData.get("email") ?? ""),
    p_role: String(formData.get("role") ?? ""),
  });
  if (error) go(`/c/${slug}/team`, "error", error.message);
  if (doctorId) {
    // New doctors get default hours (Sun-Thu 9:00-17:00); show them so the owner can adjust.
    go(`/c/${slug}/settings/doctors/${doctorId}`, "ok",
      "Doctor added. Patients can book them now. They start with Sunday to Thursday, 9:00 to 17:00: change the hours below if needed.");
  }
  go(`/c/${slug}/team`, "ok", "Team member added.");
}
