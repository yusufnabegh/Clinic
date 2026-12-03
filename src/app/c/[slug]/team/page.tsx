import Link from "next/link";
import { redirect } from "next/navigation";
import { getClinic, getRole, ROLE_LABELS, type Role } from "@/lib/clinic";
import { createClient } from "@/lib/supabase/server";
import { Button, Card, Field, Notice, inputClass } from "@/components/ui";
import { addMember, decideRequest } from "../actions";

const STAFF_ROLES: Role[] = ["owner", "doctor", "receptionist", "nurse", "accountant"];
const ALL_ROLES: Role[] = ["patient", ...STAFF_ROLES];

// Owner-only: approve new sign-ups, see the team and give people a role.
export default async function TeamPage({ params, searchParams }: PageProps<"/c/[slug]/team">) {
  const { slug } = await params;
  const sp = await searchParams;
  const clinic = await getClinic(slug);
  if ((await getRole(clinic.id)) !== "owner") redirect(`/c/${slug}/dashboard`);

  const supabase = await createClient();
  const { data } = await supabase
    .from("clinic_members")
    .select("id, role, user_id")
    .eq("clinic_id", clinic.id)
    .neq("role", "patient")
    .order("role");
  const members = data ?? [];
  const { data: profiles } = await supabase.from("profiles").select("id, full_name").in("id", members.map((m) => m.user_id));
  const nameOf = new Map((profiles ?? []).map((p) => [p.id, p.full_name]));

  // People who signed up and are waiting for the owner to give them a role.
  const code = typeof sp.code === "string" ? sp.code.trim().toUpperCase() : "";
  const { data: requests } = await supabase
    .from("access_requests")
    .select("id, user_id, full_name, phone, created_at")
    .eq("clinic_id", clinic.id)
    .eq("status", "pending")
    .order("created_at");
  const { data: requestProfiles } = requests?.length
    ? await supabase.from("profiles").select("id, access_code").in("id", requests.map((r) => r.user_id))
    : { data: [] };
  const codeOf = new Map((requestProfiles ?? []).map((p) => [p.id, p.access_code as string]));
  const waiting = (requests ?? []).filter((r) => !code || codeOf.get(r.user_id)?.includes(code));

  return (
    <div className="mx-auto max-w-2xl space-y-6">
      <div className="flex items-center justify-between">
        <h1 className="text-2xl font-semibold">Team and access</h1>
        <Link href={`/c/${slug}/dashboard`} className="text-sm underline">Back</Link>
      </div>
      <Notice error={sp.error} ok={sp.ok} />

      <section id="waiting">
        <Card
          title={`Waiting for approval (${requests?.length ?? 0})`}
          action={
            <form className="flex gap-2">
              <input name="code" defaultValue={code} placeholder="Find by code" aria-label="Find by code" className={`${inputClass} !w-36 font-mono uppercase`} />
              <Button variant="secondary" className="!px-3">Find</Button>
            </form>
          }
        >
          <p className="mb-4 text-sm text-slate-600">
            New accounts can&apos;t see anything until you approve them. Check the person&apos;s code, choose their role, then approve.
          </p>
          <ul className="divide-y divide-slate-100">
            {waiting.map((r) => (
              <li key={r.id} className="py-3">
                <form action={decideRequest.bind(null, slug, r.id)} className="flex flex-wrap items-center gap-3">
                  <div className="min-w-40 flex-1">
                    <p className="font-medium">{r.full_name}</p>
                    <p className="text-sm text-slate-500">
                      Code <b className="font-mono text-slate-800">{codeOf.get(r.user_id)}</b>
                      {r.phone && ` · ${r.phone}`}
                    </p>
                  </div>
                  <select name="role" defaultValue="patient" aria-label={`Role for ${r.full_name}`} className={`${inputClass} !w-40`}>
                    {ALL_ROLES.map((role) => <option key={role} value={role}>{ROLE_LABELS[role]}</option>)}
                  </select>
                  <Button name="decision" value="approve" className="!px-3">Approve</Button>
                  <Button name="decision" value="decline" variant="danger" className="!px-3">Decline</Button>
                </form>
              </li>
            ))}
            {!waiting.length && <li className="py-2 text-sm text-slate-500">{code ? "No one waiting with that code." : "No one is waiting."}</li>}
          </ul>
        </Card>
      </section>

      <h2 className="pt-2 text-lg font-semibold">Team</h2>
      <Card>
        <ul className="divide-y divide-slate-100">
          {members.map((m) => (
            <li key={m.id} className="flex justify-between py-2 text-sm">
              <span>{nameOf.get(m.user_id) ?? "—"}</span>
              <span className="text-slate-500">{ROLE_LABELS[m.role as Role]}</span>
            </li>
          ))}
        </ul>
      </Card>
      <Card title="Add a team member">
        <p className="mb-4 text-sm text-slate-600">The person must first create an account. Then enter their email here and choose their role. A new Doctor can be booked straight away, with hours of Sunday to Thursday, 9:00 to 17:00, which you can change.</p>
        <form action={addMember.bind(null, slug)} className="grid gap-4 sm:grid-cols-[1fr_auto_auto] sm:items-end">
          <Field label="Email"><input name="email" type="email" required className={inputClass} /></Field>
          <Field label="Role">
            <select name="role" className={inputClass}>
              {STAFF_ROLES.map((r) => <option key={r} value={r}>{ROLE_LABELS[r]}</option>)}
            </select>
          </Field>
          <Button>Add</Button>
        </form>
      </Card>
    </div>
  );
}
