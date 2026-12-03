import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import {
  BILLING, CLINICAL, FRONT_DESK, PRESCRIBERS, clinicCurrency, clinicTimeZone, formatMoney, getClinic, getRole,
} from "@/lib/clinic";
import { createClient } from "@/lib/supabase/server";
import { formatDateTime } from "@/lib/time";
import { Button, Card, Field, InvoiceState, Notice, StatusBadge, inputClass } from "@/components/ui";
import { addPrescription, addVisitNote, saveHistory } from "../actions";

type Note = { id: string; created_at: string; author_id: string; complaint: string | null; findings: string | null; diagnosis: string | null; plan: string | null; appointment_id: string | null };
type Rx = { id: string; created_at: string; prescribed_by: string; visit_note_id: string | null; medication: string; dosage: string | null; frequency: string | null; duration: string | null; instructions: string | null };

const HISTORY_FIELDS = [
  ["allergies", "Allergies"],
  ["chronic_conditions", "Long-term conditions"],
  ["current_medications", "Regular medicines"],
  ["past_surgeries", "Past operations"],
  ["family_history", "Family history"],
  ["notes", "Other notes"],
] as const;

// One patient's file. Each section only appears for roles allowed to see it,
// and the database enforces the same rules.
export default async function PatientPage({ params, searchParams }: PageProps<"/c/[slug]/patients/[id]">) {
  const { slug, id } = await params;
  const sp = await searchParams;
  const clinic = await getClinic(slug);
  const role = await getRole(clinic.id);
  if (!role || role === "patient") redirect(`/c/${slug}/dashboard`);
  const tz = clinicTimeZone(clinic);
  const currency = clinicCurrency(clinic);
  const clinical = CLINICAL.includes(role);
  const canPrescribe = PRESCRIBERS.includes(role);
  const billing = BILLING.includes(role);

  const supabase = await createClient();
  const { data: patient } = await supabase.from("patients").select("id, full_name, phone, date_of_birth").eq("id", id).eq("clinic_id", clinic.id).maybeSingle();
  if (!patient) notFound();

  const [{ data: appts }, history, notes, rxs, invoices] = await Promise.all([
    supabase.from("appointments").select("id, starts_at, status, reason, doctor:doctors(display_name)").eq("patient_id", id).order("starts_at", { ascending: false }).limit(20),
    clinical ? supabase.from("medical_histories").select("*").eq("patient_id", id).maybeSingle() : Promise.resolve({ data: null }),
    clinical ? supabase.from("visit_notes").select("*").eq("patient_id", id).order("created_at", { ascending: false }) : Promise.resolve({ data: [] }),
    clinical ? supabase.from("prescriptions").select("*").eq("patient_id", id).order("created_at", { ascending: false }) : Promise.resolve({ data: [] }),
    billing ? supabase.from("invoices").select("id, number, status, created_at").eq("patient_id", id).order("created_at", { ascending: false }) : Promise.resolve({ data: [] }),
  ]);
  const appointments = (appts ?? []) as unknown as { id: string; starts_at: string; status: string; reason: string | null; doctor: { display_name: string } | null }[];
  const noteList = (notes.data ?? []) as Note[];
  const rxList = (rxs.data ?? []) as Rx[];
  const invoiceRows = (invoices.data ?? []) as { id: string; number: number | null; status: string; created_at: string }[];
  const { data: totals } = invoiceRows.length
    ? await supabase.from("invoice_totals").select("invoice_id, total, paid").in("invoice_id", invoiceRows.map((i) => i.id))
    : { data: [] };
  const totalOf = new Map((totals ?? []).map((t) => [t.invoice_id, t]));
  const invoiceList = invoiceRows.map((i) => ({ ...i, invoice_totals: totalOf.get(i.id) }));

  // Names of the staff who wrote notes and prescriptions.
  const authorIds = [...new Set([...noteList.map((n) => n.author_id), ...rxList.map((r) => r.prescribed_by)])];
  const { data: authors } = authorIds.length ? await supabase.from("profiles").select("id, full_name").in("id", authorIds) : { data: [] };
  const nameOf = new Map((authors ?? []).map((a) => [a.id, a.full_name ?? "Staff"]));
  const h = (history.data ?? {}) as Record<string, string | null>;
  const forAppointment = typeof sp.appointment === "string" ? sp.appointment : "";

  return (
    <div className="mx-auto max-w-3xl space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold">{patient.full_name}</h1>
          <p className="text-slate-600">
            {patient.phone ?? "No phone"}
            {patient.date_of_birth && ` · Born ${patient.date_of_birth}`}
          </p>
        </div>
        <div className="flex gap-2 text-sm">
          {FRONT_DESK.includes(role) && (
            <Link href={`/c/${slug}/book?patient=${patient.id}`} className="rounded-md border border-slate-300 bg-white px-3 py-2">
              {role === "doctor" ? "Book follow-up" : "Book appointment"}
            </Link>
          )}
          {billing && <Link href={`/c/${slug}/billing/new?patient=${patient.id}`} className="rounded-md bg-brand px-3 py-2 font-medium text-white">New invoice</Link>}
          <Link href={`/c/${slug}/patients`} className="rounded-md border border-slate-300 bg-white px-3 py-2">All patients</Link>
        </div>
      </div>
      <Notice error={sp.error} ok={sp.ok} />

      {clinical && h.allergies && (
        <p className="rounded-md border border-red-200 bg-red-50 px-4 py-2 text-sm font-medium text-red-800">⚠ Allergies: {h.allergies}</p>
      )}

      <Card title="Appointments">
        <ul className="divide-y divide-slate-100 text-sm">
          {appointments.map((a) => (
            <li key={a.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
              <span>{formatDateTime(a.starts_at, tz)} · {a.doctor?.display_name}{a.reason && ` · ${a.reason}`}</span>
              <StatusBadge status={a.status} />
            </li>
          ))}
          {!appointments.length && <li className="py-2 text-slate-500">No appointments yet.</li>}
        </ul>
      </Card>

      {clinical && (
        <>
          <section id="history">
            <Card title="Medical history">
              <form action={saveHistory.bind(null, slug, patient.id)} className="space-y-3">
                <div className="grid gap-3 sm:grid-cols-2">
                  {HISTORY_FIELDS.map(([key, label]) => (
                    <Field key={key} label={label}>
                      <textarea name={key} rows={2} defaultValue={h[key] ?? ""} className={inputClass} />
                    </Field>
                  ))}
                </div>
                <Button variant="secondary">Save history</Button>
              </form>
            </Card>
          </section>

          <section id="notes">
            <Card title="Visit notes">
              <form action={addVisitNote.bind(null, slug, patient.id)} className="mb-6 space-y-3 rounded-lg bg-slate-50 p-4">
                <h3 className="font-medium">New note</h3>
                <div className="grid gap-3 sm:grid-cols-2">
                  <Field label="Complaint (why they came)"><textarea name="complaint" rows={2} className={inputClass} /></Field>
                  <Field label="Findings (examination)"><textarea name="findings" rows={2} className={inputClass} /></Field>
                  <Field label="Diagnosis"><textarea name="diagnosis" rows={2} className={inputClass} /></Field>
                  <Field label="Plan (treatment, follow-up)"><textarea name="plan" rows={2} className={inputClass} /></Field>
                </div>
                <Field label="For appointment (optional)">
                  <select name="appointment_id" defaultValue={forAppointment} className={inputClass}>
                    <option value="">None</option>
                    {appointments.map((a) => <option key={a.id} value={a.id}>{formatDateTime(a.starts_at, tz)} · {a.doctor?.display_name}</option>)}
                  </select>
                </Field>
                <p className="text-xs text-slate-500">Notes can&apos;t be edited or deleted later. To correct one, add a new note.</p>
                <Button>Save note</Button>
              </form>

              <ol className="space-y-4">
                {noteList.map((n) => (
                  <li key={n.id} className="rounded-lg border border-slate-200 p-4 text-sm">
                    <p className="mb-2 text-xs text-slate-500">{formatDateTime(n.created_at, tz)} · {nameOf.get(n.author_id)}</p>
                    <dl className="grid gap-x-4 gap-y-1 sm:grid-cols-[8rem_1fr]">
                      {([["Complaint", n.complaint], ["Findings", n.findings], ["Diagnosis", n.diagnosis], ["Plan", n.plan]] as const)
                        .filter(([, v]) => v)
                        .map(([k, v]) => (
                          <div key={k} className="contents">
                            <dt className="font-medium text-slate-600">{k}</dt>
                            <dd className="whitespace-pre-wrap">{v}</dd>
                          </div>
                        ))}
                    </dl>
                    {rxList.filter((r) => r.visit_note_id === n.id).map((r) => (
                      <p key={r.id} className="mt-2 text-slate-700">💊 {r.medication} {r.dosage}</p>
                    ))}
                  </li>
                ))}
                {!noteList.length && <li className="text-sm text-slate-500">No visit notes yet.</li>}
              </ol>
            </Card>
          </section>

          <section id="prescriptions">
            <Card title="Prescriptions">
              {canPrescribe && (
                <form action={addPrescription.bind(null, slug, patient.id)} className="mb-6 space-y-3 rounded-lg bg-slate-50 p-4">
                  <h3 className="font-medium">New prescription</h3>
                  <div className="grid gap-3 sm:grid-cols-2">
                    <Field label="Medicine"><input name="medication" required className={inputClass} placeholder="Amoxicillin" /></Field>
                    <Field label="Dose"><input name="dosage" className={inputClass} placeholder="500 mg" /></Field>
                    <Field label="How often"><input name="frequency" className={inputClass} placeholder="3 times a day" /></Field>
                    <Field label="For how long"><input name="duration" className={inputClass} placeholder="7 days" /></Field>
                  </div>
                  <Field label="Instructions"><input name="instructions" className={inputClass} placeholder="After meals" /></Field>
                  <Field label="Linked visit note (optional)">
                    <select name="visit_note_id" defaultValue={noteList[0]?.id ?? ""} className={inputClass}>
                      <option value="">None</option>
                      {noteList.map((n) => <option key={n.id} value={n.id}>{formatDateTime(n.created_at, tz)}{n.diagnosis && ` · ${n.diagnosis}`}</option>)}
                    </select>
                  </Field>
                  {h.allergies && <p className="text-sm font-medium text-red-700">⚠ Check allergies: {h.allergies}</p>}
                  <Button>Save prescription</Button>
                </form>
              )}
              <ul className="divide-y divide-slate-100 text-sm">
                {rxList.map((r) => (
                  <li key={r.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
                    <span>
                      <span className="font-medium">{r.medication}</span>
                      {[r.dosage, r.frequency, r.duration].filter(Boolean).map((x) => ` · ${x}`)}
                      <span className="block text-xs text-slate-500">{formatDateTime(r.created_at, tz)} · {nameOf.get(r.prescribed_by)}</span>
                    </span>
                    <Link href={`/c/${slug}/prescriptions/${r.id}`} className="underline">Print</Link>
                  </li>
                ))}
                {!rxList.length && <li className="py-2 text-slate-500">No prescriptions yet.</li>}
              </ul>
            </Card>
          </section>
        </>
      )}

      {billing && (
        <Card title="Invoices">
          <ul className="divide-y divide-slate-100 text-sm">
            {invoiceList.map((i) => (
              <li key={i.id}>
                <Link href={`/c/${slug}/billing/${i.id}`} className="flex justify-between gap-3 py-2 hover:bg-slate-50">
                  <span>{i.number ? `Invoice #${i.number}` : "Draft invoice"} · {formatDateTime(i.created_at, tz)}</span>
                  <span>{formatMoney(i.invoice_totals?.total ?? 0, currency)} · <InvoiceState status={i.status} total={i.invoice_totals?.total ?? 0} paid={i.invoice_totals?.paid ?? 0} /></span>
                </Link>
              </li>
            ))}
            {!invoiceList.length && <li className="py-2 text-slate-500">No invoices yet.</li>}
          </ul>
        </Card>
      )}
    </div>
  );
}
