import Link from "next/link";
import { redirect } from "next/navigation";
import { getClinic, getRole, getUser } from "@/lib/clinic";
import { createClient } from "@/lib/supabase/server";
import { Button, Card, Field, Notice, inputClass } from "@/components/ui";
import { requestAccess } from "./actions";

// A clinic's public front page.
export default async function ClinicHome({ params, searchParams }: PageProps<"/c/[slug]">) {
  const { slug } = await params;
  const sp = await searchParams;
  const clinic = await getClinic(slug);
  const user = await getUser();
  if (user && (await getRole(clinic.id))) redirect(`/c/${slug}/dashboard`);

  if (!user) {
    const next = encodeURIComponent(`/c/${slug}`);
    return (
      <div className="mx-auto max-w-md space-y-6 py-10 text-center">
        <h1 className="text-3xl font-semibold">Welcome to {clinic.name}</h1>
        <p className="text-slate-600">Book and manage your appointments online. New accounts are approved by the clinic.</p>
        <div className="flex justify-center gap-3">
          <Link href={`/signup?next=${next}`} className="rounded-md bg-brand px-4 py-2 text-sm font-medium text-white">Create an account</Link>
          <Link href={`/login?next=${next}`} className="rounded-md border border-slate-300 bg-white px-4 py-2 text-sm font-medium">Sign in</Link>
        </div>
      </div>
    );
  }

  // Signed in but not part of this clinic yet: the owner has to let them in.
  const supabase = await createClient();
  const [{ data: profile }, { data: request }] = await Promise.all([
    supabase.from("profiles").select("full_name, phone, access_code").eq("id", user.id).maybeSingle(),
    supabase.from("access_requests").select("status, created_at").eq("clinic_id", clinic.id).eq("user_id", user.id).maybeSingle(),
  ]);

  if (request?.status === "pending") {
    return (
      <div className="mx-auto max-w-md space-y-6 py-6 text-center">
        <Notice error={sp.error} />
        <h1 className="text-2xl font-semibold">Waiting for approval</h1>
        <p className="text-slate-600">
          {clinic.name} needs to approve your account before you can use it. Give them this code so they know it&apos;s you:
        </p>
        <p className="rounded-xl border-2 border-dashed border-brand bg-white py-6 font-mono text-4xl font-bold tracking-[0.3em]">{profile?.access_code}</p>
        <p className="text-sm text-slate-500">Once they approve you, refresh this page.</p>
        <Link href={`/c/${slug}`} className="inline-block rounded-md bg-brand px-4 py-2 text-sm font-medium text-white">Refresh</Link>
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-md space-y-4">
      <Notice error={sp.error} />
      {request?.status === "declined" && (
        <p role="alert" className="rounded-md border border-amber-200 bg-amber-50 px-4 py-2 text-sm text-amber-900">
          Your last request was not approved. You can contact the clinic and ask again.
        </p>
      )}
      <Card title={`Ask to join ${clinic.name}`}>
        <p className="mb-4 text-sm text-slate-600">The clinic will check your details and give you access. Your code is <b className="font-mono">{profile?.access_code}</b>.</p>
        <form action={requestAccess.bind(null, slug)} className="space-y-4">
          <Field label="Full name"><input name="full_name" required defaultValue={profile?.full_name ?? ""} className={inputClass} /></Field>
          <Field label="Mobile number"><input name="phone" type="tel" defaultValue={profile?.phone ?? ""} className={inputClass} /></Field>
          <Button>Send request</Button>
        </form>
      </Card>
    </div>
  );
}
