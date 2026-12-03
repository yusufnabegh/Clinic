import Link from "next/link";
import { redirect } from "next/navigation";
import { getClinic, getRole, getUser } from "@/lib/clinic";
import { createClient } from "@/lib/supabase/server";
import { Button, Card, Field, Notice, inputClass } from "@/components/ui";
import { joinAsPatient } from "./actions";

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
        <p className="text-slate-600">Book and manage your appointments online.</p>
        <div className="flex justify-center gap-3">
          <Link href={`/signup?next=${next}`} className="rounded-md bg-brand px-4 py-2 text-sm font-medium text-white">Create an account</Link>
          <Link href={`/login?next=${next}`} className="rounded-md border border-slate-300 bg-white px-4 py-2 text-sm font-medium">Sign in</Link>
        </div>
      </div>
    );
  }

  // Signed in but not part of this clinic yet: offer to register as a patient.
  const supabase = await createClient();
  const { data: profile } = await supabase.from("profiles").select("full_name, phone").eq("id", user.id).maybeSingle();
  return (
    <div className="mx-auto max-w-md space-y-4">
      <Notice error={sp.error} />
      <Card title={`Register as a patient at ${clinic.name}`}>
        <form action={joinAsPatient.bind(null, slug)} className="space-y-4">
          <Field label="Full name"><input name="full_name" required defaultValue={profile?.full_name ?? ""} className={inputClass} /></Field>
          <Field label="Mobile number"><input name="phone" type="tel" defaultValue={profile?.phone ?? ""} className={inputClass} /></Field>
          <Button>Register</Button>
        </form>
      </Card>
    </div>
  );
}
