import Link from "next/link";
import { redirect } from "next/navigation";
import { BILLING, clinicCurrency, clinicTimeZone, formatMoney, getClinic, getRole } from "@/lib/clinic";
import { createClient } from "@/lib/supabase/server";
import { formatDateTime } from "@/lib/time";
import { Button, Card, Field, Notice, inputClass } from "@/components/ui";
import { createInvoice } from "../actions";

export default async function NewInvoicePage({ params, searchParams }: PageProps<"/c/[slug]/billing/new">) {
  const { slug } = await params;
  const sp = await searchParams;
  const clinic = await getClinic(slug);
  const role = await getRole(clinic.id);
  if (!role || !BILLING.includes(role)) redirect(`/c/${slug}/dashboard`);
  const tz = clinicTimeZone(clinic);
  const currency = clinicCurrency(clinic);
  const patientId = typeof sp.patient === "string" ? sp.patient : "";
  const appointmentId = typeof sp.appointment === "string" ? sp.appointment : "";

  const supabase = await createClient();
  const [{ data: patients }, { data: services }, { data: appts }] = await Promise.all([
    supabase.from("patients").select("id, full_name, phone").eq("clinic_id", clinic.id).order("full_name"),
    supabase.from("services").select("id, name, price").eq("clinic_id", clinic.id).eq("active", true).order("name"),
    patientId
      ? supabase.from("appointments").select("id, starts_at, doctor:doctors(display_name)").eq("patient_id", patientId).order("starts_at", { ascending: false }).limit(10)
      : Promise.resolve({ data: [] }),
  ]);
  const appointments = (appts ?? []) as unknown as { id: string; starts_at: string; doctor: { display_name: string } | null }[];

  return (
    <div className="mx-auto max-w-2xl space-y-6">
      <div className="flex items-center justify-between">
        <h1 className="text-2xl font-semibold">New invoice</h1>
        <Link href={`/c/${slug}/billing`} className="text-sm underline">Back</Link>
      </div>
      <Notice error={sp.error} />

      {!patientId ? (
        <Card title="1. Who is it for?">
          <form className="flex gap-3">
            <select name="patient" required defaultValue="" className={inputClass}>
              <option value="" disabled>Choose a patient</option>
              {(patients ?? []).map((p) => <option key={p.id} value={p.id}>{p.full_name}{p.phone && ` · ${p.phone}`}</option>)}
            </select>
            <Button variant="secondary">Next</Button>
          </form>
        </Card>
      ) : (
        <form action={createInvoice.bind(null, slug)} className="space-y-6">
          <input type="hidden" name="patient_id" value={patientId} />
          <Card title={`Invoice for ${(patients ?? []).find((p) => p.id === patientId)?.full_name ?? "patient"}`}>
            <div className="space-y-4">
              <Field label="For appointment (optional)">
                <select name="appointment_id" defaultValue={appointmentId} className={inputClass}>
                  <option value="">None</option>
                  {appointments.map((a) => <option key={a.id} value={a.id}>{formatDateTime(a.starts_at, tz)} · {a.doctor?.display_name}</option>)}
                </select>
              </Field>

              <div>
                <p className="mb-2 text-sm font-medium text-slate-700">From the price list</p>
                <ul className="divide-y divide-slate-100 rounded-lg border border-slate-200 text-sm">
                  {(services ?? []).map((s) => (
                    <li key={s.id} className="flex items-center gap-3 px-3 py-2">
                      <input type="checkbox" name={`svc_${s.id}`} id={`svc_${s.id}`} />
                      <label htmlFor={`svc_${s.id}`} className="flex-1">{s.name}</label>
                      <span className="text-slate-600">{formatMoney(s.price, currency)}</span>
                      <input name={`qty_${s.id}`} type="number" min={1} defaultValue={1} aria-label={`${s.name} quantity`} className={`${inputClass} !w-16`} />
                    </li>
                  ))}
                  {!services?.length && <li className="px-3 py-2 text-slate-500">The price list is empty. Add prices on the Billing page, or type lines below.</li>}
                </ul>
              </div>

              <div>
                <p className="mb-2 text-sm font-medium text-slate-700">Other items (optional)</p>
                <div className="space-y-2">
                  {[0, 1, 2].map((n) => (
                    <div key={n} className="flex gap-2">
                      <input name={`desc_${n}`} placeholder="Description" className={inputClass} />
                      <input name={`price_${n}`} inputMode="decimal" placeholder={`Price (${currency})`} className={`${inputClass} !w-36`} />
                    </div>
                  ))}
                </div>
              </div>

              <Field label="Note on the invoice (optional)"><input name="notes" className={inputClass} /></Field>
            </div>
          </Card>
          <div className="flex gap-3">
            <Button name="issue" value="1">Issue invoice</Button>
            <Button variant="secondary" name="issue" value="0">Save as draft</Button>
          </div>
        </form>
      )}
    </div>
  );
}
