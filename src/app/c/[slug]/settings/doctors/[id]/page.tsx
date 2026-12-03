import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { getClinic, getRole, getUser } from "@/lib/clinic";
import { createClient } from "@/lib/supabase/server";
import { Button, Card, Field, Notice, inputClass } from "@/components/ui";
import { saveDoctor, saveHours } from "../../actions";

const DAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

// One doctor's details and weekly hours. The owner can edit everything;
// a doctor can edit their own hours (open it with /settings/doctors/mine).
export default async function DoctorPage({ params, searchParams }: PageProps<"/c/[slug]/settings/doctors/[id]">) {
  const { slug, id } = await params;
  const sp = await searchParams;
  const clinic = await getClinic(slug);
  const user = await getUser();
  const role = await getRole(clinic.id);
  if (!user || (role !== "owner" && role !== "doctor")) redirect(`/c/${slug}/dashboard`);

  const supabase = await createClient();
  const query = supabase.from("doctors").select("id, display_name, specialty, slot_minutes, active, user_id").eq("clinic_id", clinic.id);
  const { data: doctor } = await (id === "mine" ? query.eq("user_id", user.id) : query.eq("id", id)).maybeSingle();
  if (!doctor) {
    if (id === "mine") redirect(`/c/${slug}/dashboard?error=${encodeURIComponent("Your login isn't linked to a doctor yet. Ask the clinic owner.")}`);
    notFound();
  }
  const isOwner = role === "owner";
  if (!isOwner && doctor.user_id !== user.id) redirect(`/c/${slug}/dashboard`);

  const { data: rows } = await supabase.from("doctor_availability").select("weekday, start_time, end_time").eq("doctor_id", doctor.id);
  const byDay = new Map((rows ?? []).map((r) => [r.weekday, r]));
  const backTo = `/c/${slug}/settings/doctors/${id}`;

  let doctorLogins: { id: string; full_name: string | null }[] = [];
  if (isOwner) {
    const { data: members } = await supabase.from("clinic_members").select("user_id").eq("clinic_id", clinic.id).eq("role", "doctor");
    const ids = (members ?? []).map((m) => m.user_id);
    doctorLogins = ids.length ? (await supabase.from("profiles").select("id, full_name").in("id", ids)).data ?? [] : [];
  }

  return (
    <div className="mx-auto max-w-2xl space-y-6">
      <div className="flex items-center justify-between">
        <h1 className="text-2xl font-semibold">{doctor.display_name}</h1>
        <Link href={isOwner ? `/c/${slug}/settings` : `/c/${slug}/dashboard`} className="text-sm underline">Back</Link>
      </div>
      <Notice error={sp.error} ok={sp.ok} />

      <Card title="Working hours">
        <p className="mb-4 text-sm text-slate-600">Patients can only book inside these hours. Times are in the clinic&apos;s time zone.</p>
        <form action={saveHours.bind(null, slug, doctor.id, backTo)} className="space-y-3">
          {DAYS.map((name, d) => {
            const r = byDay.get(d);
            return (
              <div key={d} className="grid grid-cols-[8rem_1fr_1fr] items-center gap-3 text-sm">
                <label className="flex items-center gap-2">
                  <input type="checkbox" name={`open_${d}`} defaultChecked={!!r} />
                  {name}
                </label>
                <input type="time" name={`start_${d}`} aria-label={`${name} opening time`} defaultValue={r?.start_time?.slice(0, 5) ?? "09:00"} className={inputClass} />
                <input type="time" name={`end_${d}`} aria-label={`${name} closing time`} defaultValue={r?.end_time?.slice(0, 5) ?? "17:00"} className={inputClass} />
              </div>
            );
          })}
          <p className="text-xs text-slate-500">Tick the days this doctor works. Existing appointments are not changed.</p>
          <Button>Save hours</Button>
        </form>
      </Card>

      {isOwner && (
        <Card title="Details">
          <form action={saveDoctor.bind(null, slug, doctor.id)} className="space-y-4">
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="Name shown to patients"><input name="display_name" required defaultValue={doctor.display_name} className={inputClass} /></Field>
              <Field label="Specialty"><input name="specialty" defaultValue={doctor.specialty ?? ""} className={inputClass} /></Field>
              <Field label="Visit length">
                <select name="slot_minutes" defaultValue={String(doctor.slot_minutes)} className={inputClass}>
                  {[...new Set([10, 15, 20, 30, 45, 60, doctor.slot_minutes])].sort((a, b) => a - b).map((m) => <option key={m} value={m}>{m} minutes</option>)}
                </select>
              </Field>
              <Field label="Their login">
                <select name="user_id" defaultValue={doctor.user_id ?? ""} className={inputClass}>
                  <option value="">No login</option>
                  {doctorLogins.map((p) => <option key={p.id} value={p.id}>{p.full_name ?? "Team member"}</option>)}
                </select>
              </Field>
            </div>
            <label className="flex items-center gap-2 text-sm">
              <input type="checkbox" name="active" defaultChecked={doctor.active} />
              Patients can book with this doctor
            </label>
            <Button>Save details</Button>
          </form>
        </Card>
      )}
    </div>
  );
}
