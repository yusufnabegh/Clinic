import Link from "next/link";
import { redirect } from "next/navigation";
import { clinicTimeZone, FRONT_DESK, getClinic, getRole, getUser, type Clinic, type Role } from "@/lib/clinic";
import { createClient } from "@/lib/supabase/server";
import { addDays, dayRange, formatDateTime, formatDay, formatTime, isValidDay, todayIn } from "@/lib/time";
import { Button, Card, Notice, StatusBadge } from "@/components/ui";
import { setStatus } from "../actions";

type Appointment = {
  id: string;
  starts_at: string;
  ends_at: string;
  status: string;
  reason: string | null;
  doctor: { id: string; display_name: string; user_id: string | null } | null;
  patient: { full_name: string; phone: string | null } | null;
};

const SELECT = "id, starts_at, ends_at, status, reason, doctor:doctors(id, display_name, user_id), patient:patients(full_name, phone)";

// One page, different view per role.
export default async function Dashboard({ params, searchParams }: PageProps<"/c/[slug]/dashboard">) {
  const { slug } = await params;
  const sp = await searchParams;
  const clinic = await getClinic(slug);
  const user = await getUser();
  if (!user) redirect(`/login?next=/c/${slug}/dashboard`);
  const role = await getRole(clinic.id);
  if (!role) redirect(`/c/${slug}`);

  return (
    <div className="space-y-6">
      <Notice error={sp.error} ok={sp.ok} />
      {role === "patient" ? (
        <PatientView clinic={clinic} />
      ) : (
        <StaffView clinic={clinic} role={role} userId={user.id} day={isValidDay(sp.date) ? sp.date : todayIn(clinicTimeZone(clinic))} mine={sp.view !== "all"} />
      )}
    </div>
  );
}

async function PatientView({ clinic }: { clinic: Clinic }) {
  const tz = clinicTimeZone(clinic);
  const supabase = await createClient();
  // RLS means this only ever returns the patient's own appointments.
  const { data } = await supabase.from("appointments").select(SELECT)
    .gte("ends_at", new Date().toISOString()).order("starts_at");
  const upcoming = (data ?? []) as unknown as Appointment[];

  return (
    <Card
      title="My upcoming appointments"
      action={<Link href={`/c/${clinic.slug}/book`} className="rounded-md bg-brand px-4 py-2 text-sm font-medium text-white">Book appointment</Link>}
    >
      {upcoming.length === 0 ? (
        <p className="text-sm text-slate-500">You have no upcoming appointments.</p>
      ) : (
        <ul className="divide-y divide-slate-100">
          {upcoming.map((a) => (
            <li key={a.id} className="flex flex-wrap items-center justify-between gap-3 py-3">
              <div>
                <p className="font-medium">{formatDateTime(a.starts_at, tz)}</p>
                <p className="text-sm text-slate-600">{a.doctor?.display_name}{a.reason && ` · ${a.reason}`}</p>
              </div>
              <div className="flex items-center gap-3">
                <StatusBadge status={a.status} />
                {["booked", "confirmed"].includes(a.status) && (
                  <form action={setStatus.bind(null, clinic.slug)}>
                    <input type="hidden" name="appointment" value={a.id} />
                    <input type="hidden" name="status" value="cancelled" />
                    <input type="hidden" name="back" value={`/c/${clinic.slug}/dashboard`} />
                    <Button variant="danger" className="!px-3 !py-1">Cancel</Button>
                  </form>
                )}
              </div>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}

const NEXT_STEPS: Record<string, { status: string; label: string; variant?: "secondary" | "danger" }[]> = {
  booked: [{ status: "confirmed", label: "Confirm" }, { status: "checked_in", label: "Check in" }, { status: "cancelled", label: "Cancel", variant: "danger" }],
  confirmed: [{ status: "checked_in", label: "Check in" }, { status: "no_show", label: "No-show", variant: "danger" }, { status: "cancelled", label: "Cancel", variant: "danger" }],
  checked_in: [{ status: "completed", label: "Complete" }],
};

async function StaffView({ clinic, role, userId, day, mine }: { clinic: Clinic; role: Role; userId: string; day: string; mine: boolean }) {
  const tz = clinicTimeZone(clinic);
  const { start, end } = dayRange(day, tz);
  const supabase = await createClient();
  const { data } = await supabase.from("appointments").select(SELECT)
    .gte("starts_at", start).lt("starts_at", end).order("starts_at");
  let appts = (data ?? []) as unknown as Appointment[];

  const isDoctor = role === "doctor";
  if (isDoctor && mine) appts = appts.filter((a) => a.doctor?.user_id === userId);
  const canManage = FRONT_DESK.includes(role);
  const base = `/c/${clinic.slug}/dashboard`;
  const q = (d: string) => `${base}?date=${d}${isDoctor && !mine ? "&view=all" : ""}`;
  const back = q(day);

  const counts = appts.reduce<Record<string, number>>((acc, a) => ({ ...acc, [a.status]: (acc[a.status] ?? 0) + 1 }), {});

  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold">{isDoctor && mine ? "My schedule" : "Clinic schedule"}</h1>
          <p className="text-slate-600">{formatDay(day)}</p>
        </div>
        <div className="flex flex-wrap items-center gap-2 text-sm">
          <Link className="rounded-md border border-slate-300 bg-white px-3 py-2" href={q(addDays(day, -1))}>← Previous</Link>
          <Link className="rounded-md border border-slate-300 bg-white px-3 py-2" href={q(todayIn(tz))}>Today</Link>
          <Link className="rounded-md border border-slate-300 bg-white px-3 py-2" href={q(addDays(day, 1))}>Next →</Link>
          {isDoctor && (
            <Link className="rounded-md border border-slate-300 bg-white px-3 py-2" href={`${base}?date=${day}${mine ? "&view=all" : ""}`}>
              {mine ? "Whole clinic" : "Only mine"}
            </Link>
          )}
          {canManage && <Link className="rounded-md bg-brand px-3 py-2 font-medium text-white" href={`/c/${clinic.slug}/book?date=${day}`}>New appointment</Link>}
          {role === "owner" && <Link className="rounded-md border border-slate-300 bg-white px-3 py-2" href={`/c/${clinic.slug}/team`}>Team</Link>}
          {role === "owner" && <Link className="rounded-md border border-slate-300 bg-white px-3 py-2" href={`/c/${clinic.slug}/settings`}>Settings</Link>}
          {isDoctor && <Link className="rounded-md border border-slate-300 bg-white px-3 py-2" href={`/c/${clinic.slug}/settings/doctors/mine`}>My working hours</Link>}
        </div>
      </div>

      {role === "accountant" && (
        <Card title="Day summary">
          <p className="text-sm text-slate-600">
            {appts.length} appointments · {counts.completed ?? 0} completed · {counts.cancelled ?? 0} cancelled · {counts.no_show ?? 0} no-shows.
            Invoices and payments will be added in a later step.
          </p>
        </Card>
      )}

      <Card>
        {appts.length === 0 ? (
          <p className="text-sm text-slate-500">No appointments on this day.</p>
        ) : (
          <ul className="divide-y divide-slate-100">
            {appts.map((a) => (
              <li key={a.id} className="flex flex-wrap items-center justify-between gap-3 py-3">
                <div className="flex items-center gap-4">
                  <span className="w-24 font-mono text-sm">{formatTime(a.starts_at, tz)}–{formatTime(a.ends_at, tz)}</span>
                  <div>
                    <p className="font-medium">{a.patient?.full_name}</p>
                    <p className="text-sm text-slate-600">
                      {a.doctor?.display_name}
                      {a.patient?.phone && ` · ${a.patient.phone}`}
                      {a.reason && ` · ${a.reason}`}
                    </p>
                  </div>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <StatusBadge status={a.status} />
                  {canManage && (NEXT_STEPS[a.status] ?? []).map((s) => (
                    <form key={s.status} action={setStatus.bind(null, clinic.slug)}>
                      <input type="hidden" name="appointment" value={a.id} />
                      <input type="hidden" name="status" value={s.status} />
                      <input type="hidden" name="back" value={back} />
                      <Button variant={s.variant ?? "secondary"} className="!px-3 !py-1">{s.label}</Button>
                    </form>
                  ))}
                </div>
              </li>
            ))}
          </ul>
        )}
      </Card>
    </>
  );
}
