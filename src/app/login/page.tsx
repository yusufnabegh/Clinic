import Link from "next/link";
import { signIn } from "@/app/auth-actions";
import { Button, Field, Notice, inputClass } from "@/components/ui";
import { safeNext } from "@/lib/redirect";

export default async function LoginPage({ searchParams }: PageProps<"/login">) {
  const sp = await searchParams;
  const next = safeNext(sp.next as string);
  return (
    <main className="mx-auto w-full max-w-sm flex-1 space-y-6 px-4 py-16">
      <h1 className="text-2xl font-semibold">Sign in</h1>
      <Notice error={sp.error} ok={sp.ok} />
      <form action={signIn} className="space-y-4">
        <input type="hidden" name="next" value={next} />
        <Field label="Email"><input name="email" type="email" required autoComplete="email" className={inputClass} /></Field>
        <Field label="Password"><input name="password" type="password" required autoComplete="current-password" className={inputClass} /></Field>
        <Button className="w-full">Sign in</Button>
      </form>
      <p className="text-sm text-slate-600">
        New here? <Link className="font-medium text-brand underline" href={`/signup?next=${encodeURIComponent(next)}`}>Create an account</Link>
      </p>
    </main>
  );
}
