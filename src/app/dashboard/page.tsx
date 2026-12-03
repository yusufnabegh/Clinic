import Link from "next/link";
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { getUser, ROLE_LABELS, type Role } from "@/lib/clinic";
import { signOut } from "@/app/auth-actions";
import { Button } from "@/components/ui";

// "My clinics": where you land after signing in.
export default async function MyClinics() {
  const user = await getUser();
  if (!user) redirect("/login?next=/dashboard");

  const supabase = await createClient();
  const { data } = await supabase
    .from("clinic_members")
    .select("role, clinic:clinics(slug, name)")
    .eq("user_id", user.id);
  const memberships = (data ?? []) as unknown as { role: Role; clinic: { slug: string; name: string } }[];

  const [{ data: profile }, { data: requests }] = await Promise.all([
    supabase.from("profiles").select("access_code").eq("id", user.id).maybeSingle(),
    supabase.from("access_requests").select("status, clinic:clinics(slug, name)").eq("user_id", user.id).eq("status", "pending"),
  ]);
  const pending = (requests ?? []) as unknown as { clinic: { slug: string; name: string } }[];

  if (memberships.length === 1 && !pending.length) redirect(`/c/${memberships[0].clinic.slug}/dashboard`);

  return (
    <main className="mx-auto w-full max-w-2xl flex-1 space-y-6 px-4 py-16">
      <div className="flex items-center justify-between">
        <h1 className="text-2xl font-semibold">My clinics</h1>
        <form action={signOut}><Button variant="secondary">Sign out</Button></form>
      </div>
      <p className="rounded-lg bg-white p-4 text-sm text-slate-600 shadow-sm">
        Your personal code: <b className="font-mono text-lg tracking-widest text-slate-900">{profile?.access_code}</b>
        <span className="block">Give it to a clinic so they can find and approve your account.</span>
      </p>
      {pending.map((r) => (
        <p key={r.clinic.slug} className="rounded-md border border-amber-200 bg-amber-50 px-4 py-2 text-sm text-amber-900">
          Waiting for {r.clinic.name} to approve you.
        </p>
      ))}
      {memberships.length === 0 ? (
        <p className="text-slate-600">
          You are not part of any clinic yet. <Link className="underline" href="/">Choose a clinic</Link> to ask for access.
        </p>
      ) : (
        <ul className="space-y-3">
          {memberships.map((m) => (
            <li key={m.clinic.slug}>
              <Link href={`/c/${m.clinic.slug}/dashboard`} className="flex justify-between rounded-xl border border-slate-200 bg-white p-4 hover:border-slate-400">
                <span className="font-medium">{m.clinic.name}</span>
                <span className="text-sm text-slate-500">{ROLE_LABELS[m.role]}</span>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </main>
  );
}
