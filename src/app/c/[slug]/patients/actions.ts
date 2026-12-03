"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { withMessage } from "@/lib/redirect";
import { createClient } from "@/lib/supabase/server";

// Medical records. The database decides who may do each of these
// (doctors, nurses and the owner; prescriptions only doctors and the owner).

function go(path: string, kind: "ok" | "error", message: string): never {
  redirect(withMessage(path, kind, message));
}
const text = (f: FormData, k: string) => String(f.get(k) ?? "").trim() || null;

async function clinicId(slug: string) {
  const supabase = await createClient();
  const { data } = await supabase.from("clinics").select("id").eq("slug", slug).single();
  return { supabase, clinicId: data?.id as string };
}

export async function saveHistory(slug: string, patientId: string, formData: FormData) {
  const { supabase, clinicId: cid } = await clinicId(slug);
  const back = `/c/${slug}/patients/${patientId}`;
  const { error } = await supabase.from("medical_histories").upsert({
    patient_id: patientId,
    clinic_id: cid,
    allergies: text(formData, "allergies"),
    chronic_conditions: text(formData, "chronic_conditions"),
    current_medications: text(formData, "current_medications"),
    past_surgeries: text(formData, "past_surgeries"),
    family_history: text(formData, "family_history"),
    notes: text(formData, "notes"),
  });
  if (error) go(`${back}#history`, "error", "Could not save the history: " + error.message);
  revalidatePath(back);
  go(`${back}#history`, "ok", "Medical history saved.");
}

export async function addVisitNote(slug: string, patientId: string, formData: FormData) {
  const { supabase, clinicId: cid } = await clinicId(slug);
  const back = `/c/${slug}/patients/${patientId}`;
  const fields = {
    complaint: text(formData, "complaint"),
    findings: text(formData, "findings"),
    diagnosis: text(formData, "diagnosis"),
    plan: text(formData, "plan"),
  };
  if (!Object.values(fields).some(Boolean)) go(back, "error", "Write something in at least one box.");
  const { data: { user } } = await supabase.auth.getUser();
  const { error } = await supabase.from("visit_notes").insert({
    clinic_id: cid,
    patient_id: patientId,
    appointment_id: text(formData, "appointment_id"),
    author_id: user?.id,
    ...fields,
  });
  if (error) go(back, "error", "Could not save the note: " + error.message);
  revalidatePath(back);
  go(`${back}#notes`, "ok", "Visit note saved.");
}

export async function addPrescription(slug: string, patientId: string, formData: FormData) {
  const { supabase, clinicId: cid } = await clinicId(slug);
  const back = `/c/${slug}/patients/${patientId}`;
  const medication = text(formData, "medication");
  if (!medication) go(back, "error", "Please enter the medicine name.");
  const { data: { user } } = await supabase.auth.getUser();
  const { error } = await supabase.from("prescriptions").insert({
    clinic_id: cid,
    patient_id: patientId,
    visit_note_id: text(formData, "visit_note_id"),
    prescribed_by: user?.id,
    medication,
    dosage: text(formData, "dosage"),
    frequency: text(formData, "frequency"),
    duration: text(formData, "duration"),
    instructions: text(formData, "instructions"),
  });
  if (error) go(back, "error", "Could not save the prescription: " + error.message);
  revalidatePath(back);
  go(`${back}#prescriptions`, "ok", "Prescription saved.");
}
