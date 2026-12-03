import { cache } from "react";
import { notFound } from "next/navigation";
import { createClient } from "@/lib/supabase/server";

export type Role = "owner" | "doctor" | "receptionist" | "nurse" | "accountant" | "patient";

export type Clinic = {
  id: string;
  slug: string;
  name: string;
  branding: { primary_color?: string; logo_url?: string };
  settings: { timezone?: string; require_staff_2fa?: boolean; currency?: string };
};

export const ROLE_LABELS: Record<Role, string> = {
  owner: "Owner",
  doctor: "Doctor",
  receptionist: "Receptionist",
  nurse: "Nurse",
  accountant: "Accountant",
  patient: "Patient",
};

/** Roles that can book appointments and manage the schedule. */
export const FRONT_DESK: Role[] = ["owner", "doctor", "receptionist", "nurse"];

export const getUser = cache(async () => {
  const supabase = await createClient();
  const { data } = await supabase.auth.getUser();
  return data.user;
});

export const getClinic = cache(async (slug: string): Promise<Clinic> => {
  const supabase = await createClient();
  const { data } = await supabase.from("clinics").select("id, slug, name, branding, settings").eq("slug", slug).maybeSingle();
  if (!data) notFound();
  return data as Clinic;
});

/** The signed-in user's role in this clinic, or null if they are not a member. */
export const getRole = cache(async (clinicId: string): Promise<Role | null> => {
  const user = await getUser();
  if (!user) return null;
  const supabase = await createClient();
  const { data } = await supabase
    .from("clinic_members")
    .select("role")
    .eq("clinic_id", clinicId)
    .eq("user_id", user.id)
    .maybeSingle();
  return (data?.role as Role) ?? null;
});

/** Only accept a plain hex colour from the clinic's config, so it is safe to put in CSS. */
export function brandColor(clinic: Clinic) {
  const c = clinic.branding?.primary_color ?? "";
  return /^#[0-9a-fA-F]{6}$/.test(c) ? c : "#0f766e";
}

export function clinicTimeZone(clinic: Clinic) {
  return clinic.settings?.timezone || "Africa/Cairo";
}

/** "aal2" when this session signed in with a 2FA code, otherwise "aal1". */
export const getAal = cache(async () => {
  const supabase = await createClient();
  const { data } = await supabase.auth.mfa.getAuthenticatorAssuranceLevel();
  return data?.currentLevel ?? "aal1";
});

export const TIME_ZONES = [
  "Africa/Cairo", "Asia/Riyadh", "Asia/Dubai", "Asia/Kuwait", "Asia/Qatar", "Asia/Amman",
  "Africa/Casablanca", "Europe/Istanbul", "Europe/London", "UTC",
];

/** Roles that can read and write medical records. */
export const CLINICAL: Role[] = ["owner", "doctor", "nurse"];
/** Roles that can write prescriptions. */
export const PRESCRIBERS: Role[] = ["owner", "doctor"];
/** Roles that handle invoices and payments. */
export const BILLING: Role[] = ["owner", "accountant", "receptionist"];
/** Roles that manage the price list. */
export const PRICE_LIST: Role[] = ["owner", "accountant"];

export const CURRENCIES = ["EGP", "SAR", "AED", "KWD", "QAR", "JOD", "MAD", "TRY", "USD", "EUR", "GBP"];

export function clinicCurrency(clinic: Clinic) {
  return clinic.settings?.currency && CURRENCIES.includes(clinic.settings.currency) ? clinic.settings.currency : "EGP";
}

export function formatMoney(amount: number | string, currency: string) {
  return new Intl.NumberFormat("en-EG", { style: "currency", currency, minimumFractionDigits: 2 }).format(Number(amount));
}
