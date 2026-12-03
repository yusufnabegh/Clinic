import Link from "next/link";
import { redirect } from "next/navigation";
import { getClinic, getRole, ROLE_LABELS, type Role } from "@/lib/clinic";
import { createClient } from "@/lib/supabase/server";
import { Button, Card, Field, Notice, inputClass } from "@/components/ui";
import { addMember } from "../actions";

const STAFF_ROLES: Role[] = ["owner", "doctor", "receptionist", "nurse", "accountant"];

// Owner-only: see the team and give people a role.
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

  return (
    <div className="mx-auto max-w-2xl space-y-6">
      <div className="flex items-center justify-between">
        <h1 className="text-2xl font-semibold">Team</h1>
        <Link href={`/c/${slug}/dashboard`} className="text-sm underline">Back</Link>
      </div>
      <Notice error={sp.error} ok={sp.ok} />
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
