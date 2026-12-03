import { redirect } from "next/navigation";
import { getUser } from "@/lib/clinic";
import { safeNext } from "@/lib/redirect";
import { signOut } from "@/app/auth-actions";
import { Button, Field, Notice, inputClass } from "@/components/ui";
import { verifyCode } from "./actions";

export default async function MfaPage({ searchParams }: PageProps<"/mfa">) {
  const sp = await searchParams;
  if (!(await getUser())) redirect("/login");
  const next = safeNext(sp.next as string);
  return (
    <main className="mx-auto w-full max-w-sm flex-1 space-y-6 px-4 py-16">
      <h1 className="text-2xl font-semibold">Enter your code</h1>
      <p className="text-sm text-slate-600">Open your authenticator app (for example Google Authenticator or Microsoft Authenticator) and type the 6-digit code for Clinic.</p>
      <Notice error={sp.error} />
      <form action={verifyCode} className="space-y-4">
        <input type="hidden" name="next" value={next} />
        <Field label="6-digit code">
          <input name="code" inputMode="numeric" autoComplete="one-time-code" pattern="[0-9 ]{6,7}" maxLength={7} required autoFocus className={`${inputClass} text-center font-mono text-lg tracking-widest`} />
        </Field>
        <Button className="w-full">Continue</Button>
      </form>
      <form action={signOut}><button className="text-sm text-slate-600 underline">Sign out</button></form>
    </main>
  );
}
