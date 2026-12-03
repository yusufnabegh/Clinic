import Link from "next/link";
import { signUp } from "@/app/auth-actions";
import { Button, Field, Notice, inputClass } from "@/components/ui";
import { safeNext } from "@/lib/redirect";

export default async function SignUpPage({ searchParams }: PageProps<"/signup">) {
  const sp = await searchParams;
  const next = safeNext(sp.next as string);
  return (
    <main className="mx-auto w-full max-w-sm flex-1 space-y-6 px-4 py-16">
      <h1 className="text-2xl font-semibold">Create your account</h1>
      <Notice error={sp.error} />
      <form action={signUp} className="space-y-4">
        <input type="hidden" name="next" value={next} />
        <Field label="Full name"><input name="full_name" required autoComplete="name" className={inputClass} /></Field>
        <Field label="Mobile number"><input name="phone" type="tel" autoComplete="tel" className={inputClass} /></Field>
        <Field label="Email"><input name="email" type="email" required autoComplete="email" className={inputClass} /></Field>
        <Field label="Password (8+ characters)"><input name="password" type="password" minLength={8} required autoComplete="new-password" className={inputClass} /></Field>
        <Button className="w-full">Create account</Button>
      </form>
      <p className="text-sm text-slate-600">
        Already have an account? <Link className="font-medium text-brand underline" href={`/login?next=${encodeURIComponent(next)}`}>Sign in</Link>
      </p>
    </main>
  );
}
