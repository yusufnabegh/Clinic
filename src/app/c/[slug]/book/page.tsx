import Link from "next/link";
import { redirect } from "next/navigation";
import { clinicTimeZone, FRONT_DESK, getClinic, getRole, getUser } from "@/lib/clinic";
import { createClient } from "@/lib/supabase/server";
import { formatDay, formatTime, isValidDay, todayIn } from "@/lib/time";
import { Button, Card, Field, Notice, inputClass } from "@/components/ui";
import { bookAppointment } from "../actions";

// Booking in two steps: 1) pick doctor and day, 2) pick a free time.
export default async function BookPage({ params, searchParams }: PageProps<"/c/[slug]/book">) {
  const { slug } = await params;
  const sp = await searchParams;
  const clinic = await getClinic(slug);
  if (!(await getUser())) redirect(`/login?next=/c/${slug}/book`);
  const role = await getRole(clinic.id);
  if (!role) redirect(`/c/${slug}`);
  if (role !== "patient" && !FRONT_DESK.includes(role)) redirect(`/c/${slug}/dashboard?error=${encodeURIComponent("Your role cannot book appointments.")}`);

  const tz = clinicTimeZone(clinic);
  const today = todayIn(tz);
  const day = isValidDay(sp.date) && sp.date >= today ? sp.date : today;
  const patientParam = typeof sp.patient === "string" ? sp.patient : "";

  const supabase = await createClient();
  // Doctors don't run the front desk: they only book follow-ups for a patient
  // they are seeing (opened from that patient's page), with themself.
  let myDoctorId = "";
  if (role === "doctor") {
    const { data: me } = await supabase.from("doctors").select("id").eq("clinic_id", clinic.id).eq("user_id", (await getUser())!.id).maybeSingle();
    myDoctorId = me?.id ?? "";
    if (!patientParam) redirect(`/c/${slug}/patients?ok=${encodeURIComponent("To book a follow-up, open the patient and click Book follow-up.")}`);
  }
  const doctorId = typeof sp.doctor === "string" ? sp.doctor : myDoctorId;
  const { data: doctors } = await supabase.from("doctors").select("id, display_name, specialty").eq("clinic_id", clinic.id).eq("active", true).order("display_name");
  const doctor = doctors?.find((d) => d.id === doctorId);

  let slots: string[] = [];
  if (doctor) {
    const { data } = await supabase.rpc("available_slots", { p_doctor: doctor.id, p_day: day });
    slots = ((data ?? []) as { starts_at: string }[]).map((s) => s.starts_at);
  }

  const isStaff = role !== "patient";
  const patients = isStaff
    ? ((await supabase.from("patients").select("id, full_name, phone").eq("clinic_id", clinic.id).order("full_name")).data ?? [])
    : [];

  return (
    <div className="mx-auto max-w-2xl space-y-6">
      <div className="flex items-center justify-between">
        <h1 className="text-2xl font-semibold">Book an appointment</h1>
        <Link href={`/c/${slug}/dashboard`} className="text-sm underline">Back</Link>
      </div>
      <Notice error={sp.error} />

      <Card title="1. Doctor and day">
        <form className="grid gap-4 sm:grid-cols-[1fr_auto_auto] sm:items-end">
          {patientParam && <input type="hidden" name="patient" value={patientParam} />}
          <Field label="Doctor">
            <select name="doctor" defaultValue={doctorId} required className={inputClass}>
              <option value="" disabled>Choose a doctor</option>
              {doctors?.map((d) => (
                <option key={d.id} value={d.id}>{d.display_name}{d.specialty && ` (${d.specialty})`}</option>
              ))}
            </select>
          </Field>
          <Field label="Day"><input type="date" name="date" min={today} defaultValue={day} required className={inputClass} /></Field>
          <Button variant="secondary">Show times</Button>
        </form>
      </Card>

      {doctor && (
        <Card title={`2. Choose a time with ${doctor.display_name}`}>
          <p className="mb-4 text-sm text-slate-600">{formatDay(day)} · times shown in clinic time</p>
          {slots.length === 0 ? (
            <p className="text-sm text-slate-500">No free times on this day. Try another day.</p>
          ) : (
            <form action={bookAppointment.bind(null, slug)} className="space-y-5">
              <input type="hidden" name="doctor" value={doctor.id} />
              <input type="hidden" name="date" value={day} />
              <div className="flex flex-wrap gap-2">
                {slots.map((s) => (
                  <label key={s} className="cursor-pointer">
                    <input type="radio" name="starts_at" value={s} required className="peer sr-only" />
                    <span className="block rounded-md border border-slate-300 bg-white px-3 py-2 font-mono text-sm peer-checked:border-brand peer-checked:bg-brand peer-checked:text-white peer-focus-visible:ring-2 peer-focus-visible:ring-brand/40">
                      {formatTime(s, tz)}
                    </span>
                  </label>
                ))}
              </div>

              {isStaff && (
                <div className="space-y-3 rounded-lg bg-slate-50 p-4">
                  <Field label="Patient">
                    <select name="patient_id" defaultValue={patientParam} className={inputClass}>
                      <option value="">Choose an existing patient</option>
                      {patients.map((p) => (
                        <option key={p.id} value={p.id}>{p.full_name}{p.phone && ` · ${p.phone}`}</option>
                      ))}
                    </select>
                  </Field>
                  <p className="text-xs text-slate-500">Or add a new patient:</p>
                  <div className="grid gap-3 sm:grid-cols-2">
                    <input name="new_patient_name" placeholder="Full name" className={inputClass} />
                    <input name="new_patient_phone" placeholder="Mobile number" type="tel" className={inputClass} />
                  </div>
                </div>
              )}

              <Field label="Reason for visit (optional)"><input name="reason" maxLength={200} className={inputClass} /></Field>
              <Button>Book appointment</Button>
            </form>
          )}
        </Card>
      )}
    </div>
  );
}
