import Link from "next/link";
import { redirect } from "next/navigation";
import { brandColor, clinicCurrency, clinicTimeZone, CURRENCIES, getAal, getClinic, getRole, TIME_ZONES } from "@/lib/clinic";
import { createClient } from "@/lib/supabase/server";
import { Button, Card, Field, Notice, inputClass } from "@/components/ui";
import { addDoctor, saveClinic } from "./actions";

// Owner-only: the clinic's look, rules and doctors.
export default async function SettingsPage({ params, searchParams }: PageProps<"/c/[slug]/settings">) {
  const { slug } = await params;
  const sp = await searchParams;
  const clinic = await getClinic(slug);
  if ((await getRole(clinic.id)) !== "owner") redirect(`/c/${slug}/dashboard`);
  const aal = await getAal();

  const supabase = await createClient();
  const [{ data: doctors }, { data: doctorMembers }] = await Promise.all([
    supabase.from("doctors").select("id, display_name, specialty, slot_minutes, active, user_id").eq("clinic_id", clinic.id).order("display_name"),
    supabase.from("clinic_members").select("user_id").eq("clinic_id", clinic.id).eq("role", "doctor"),
  ]);
  const linked = new Set((doctors ?? []).map((d) => d.user_id).filter(Boolean));
  const unlinkedIds = (doctorMembers ?? []).map((m) => m.user_id).filter((id) => !linked.has(id));
  const { data: unlinked } = unlinkedIds.length
    ? await supabase.from("profiles").select("id, full_name").in("id", unlinkedIds)
    : { data: [] as { id: string; full_name: string | null }[] };

  const tz = clinicTimeZone(clinic);

  return (
    <div className="mx-auto max-w-2xl space-y-6">
      <div className="flex items-center justify-between">
        <h1 className="text-2xl font-semibold">Clinic settings</h1>
        <Link href={`/c/${slug}/dashboard`} className="text-sm underline">Back</Link>
      </div>
      <Notice error={sp.error} ok={sp.ok} />

      <Card title="Look and rules">
        <form action={saveClinic.bind(null, slug)} className="space-y-4">
          <Field label="Clinic name"><input name="name" required defaultValue={clinic.name} className={inputClass} /></Field>
          <div className="grid gap-4 sm:grid-cols-[auto_1fr]">
            <Field label="Main colour">
              <input name="primary_color" type="color" defaultValue={brandColor(clinic)} className="h-10 w-20 cursor-pointer rounded-md border border-slate-300 bg-white p-1" />
            </Field>
            <Field label="Logo link (optional, must start with https://)">
              <input name="logo_url" type="url" placeholder="https://example.com/logo.png" defaultValue={clinic.branding?.logo_url ?? ""} className={inputClass} />
            </Field>
          </div>
          <Field label="Time zone">
            <select name="timezone" defaultValue={tz} className={inputClass}>
              {(TIME_ZONES.includes(tz) ? TIME_ZONES : [tz, ...TIME_ZONES]).map((z) => <option key={z} value={z}>{z.replace("_", " ")}</option>)}
            </select>
          </Field>
          <Field label="Currency for invoices">
            <select name="currency" defaultValue={clinicCurrency(clinic)} className={inputClass}>
              {CURRENCIES.map((c) => <option key={c} value={c}>{c}</option>)}
            </select>
          </Field>
          <label className="flex items-start gap-3 rounded-lg bg-slate-50 p-3 text-sm">
            <input type="checkbox" name="require_staff_2fa" defaultChecked={!!clinic.settings?.require_staff_2fa} className="mt-1" />
            <span>
              <b>Require two-factor sign-in for all staff</b>
              <span className="block text-slate-600">
                Staff must enter a code from an app on their phone each time they sign in. Patients are not affected.
                {aal !== "aal2" && !clinic.settings?.require_staff_2fa && (
                  <> To switch this on, first <Link className="underline" href={`/account/security?clinic=${slug}`}>turn on two-factor sign-in for yourself</Link>.</>
                )}
              </span>
            </span>
          </label>
          <Button>Save</Button>
        </form>
      </Card>

      <Card title="Doctors">
        <ul className="mb-6 divide-y divide-slate-100">
          {(doctors ?? []).map((d) => (
            <li key={d.id} className="flex items-center justify-between gap-3 py-2 text-sm">
              <span>
                <span className="font-medium">{d.display_name}</span>
                <span className="text-slate-500">{d.specialty && ` · ${d.specialty}`} · {d.slot_minutes}-minute visits{!d.active && " · hidden"}</span>
              </span>
              <Link href={`/c/${slug}/settings/doctors/${d.id}`} className="shrink-0 underline">Edit and hours</Link>
            </li>
          ))}
          {!doctors?.length && <li className="py-2 text-sm text-slate-500">No doctors yet.</li>}
        </ul>

        <h3 className="mb-3 font-medium">Add a doctor</h3>
        <form action={addDoctor.bind(null, slug)} className="space-y-4">
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Name shown to patients"><input name="display_name" required placeholder="Dr. Sara Ali" className={inputClass} /></Field>
            <Field label="Specialty (optional)"><input name="specialty" className={inputClass} /></Field>
            <Field label="Visit length">
              <select name="slot_minutes" defaultValue="30" className={inputClass}>
                {[10, 15, 20, 30, 45, 60].map((m) => <option key={m} value={m}>{m} minutes</option>)}
              </select>
            </Field>
            <Field label="Their login (optional)">
              <select name="user_id" defaultValue="" className={inputClass}>
                <option value="">No login yet</option>
                {(unlinked ?? []).map((p) => <option key={p.id} value={p.id}>{p.full_name ?? "Team member"}</option>)}
              </select>
            </Field>
          </div>
          <p className="text-xs text-slate-500">To link a login, first add the person on the Team page with the Doctor role.</p>
          <Button>Add doctor</Button>
        </form>
      </Card>
    </div>
  );
}
