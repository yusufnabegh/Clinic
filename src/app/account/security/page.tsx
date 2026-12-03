import Link from "next/link";
import { redirect } from "next/navigation";
import { getUser } from "@/lib/clinic";
import { createClient } from "@/lib/supabase/server";
import { Button, Card, Notice } from "@/components/ui";
import { EnrollTotp } from "./enroll";
import { removeFactor } from "./actions";

// Your account's sign-in security: turn two-factor sign-in on or off.
export default async function SecurityPage({ searchParams }: PageProps<"/account/security">) {
  const sp = await searchParams;
  const user = await getUser();
  if (!user) redirect("/login?next=/account/security");

  const supabase = await createClient();
  const { data: factors } = await supabase.auth.mfa.listFactors();
  const verified = factors?.totp ?? [];
  const clinic = typeof sp.clinic === "string" ? sp.clinic : "";

  return (
    <main className="mx-auto w-full max-w-xl flex-1 space-y-6 px-4 py-12">
      <div className="flex items-center justify-between">
        <h1 className="text-2xl font-semibold">Sign-in security</h1>
        <Link href={clinic ? `/c/${clinic}/dashboard` : "/dashboard"} className="text-sm underline">Back</Link>
      </div>
      {clinic && sp.required && verified.length === 0 && (
        <p role="alert" className="rounded-md border border-amber-200 bg-amber-50 px-4 py-2 text-sm text-amber-900">
          Your clinic requires two-factor sign-in for staff. Set it up below to continue.
        </p>
      )}
      <Notice error={sp.error} ok={sp.ok} />
      <Card title="Two-factor sign-in">
        <p className="mb-4 text-sm text-slate-600">
          With two-factor sign-in, signing in needs your password <b>and</b> a 6-digit code from an app on your phone.
          Someone who steals your password still can&apos;t get in.
        </p>
        {verified.length > 0 ? (
          <div className="flex flex-wrap items-center justify-between gap-3">
            <p className="text-sm font-medium text-emerald-700">✓ On</p>
            <form action={removeFactor}>
              <input type="hidden" name="factor" value={verified[0].id} />
              <Button variant="danger">Turn off</Button>
            </form>
          </div>
        ) : (
          <EnrollTotp />
        )}
      </Card>
    </main>
  );
}
