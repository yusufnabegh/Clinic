import Link from "next/link";
import { createClient } from "@/lib/supabase/server";
import { getUser } from "@/lib/clinic";

export default async function Home() {
  const supabase = await createClient();
  const [{ data: clinics }, user] = await Promise.all([
    supabase.from("clinics").select("slug, name, branding").order("name"),
    getUser(),
  ]);

  return (
    <main className="mx-auto w-full max-w-2xl flex-1 space-y-8 px-4 py-16">
      <div className="space-y-2">
        <h1 className="text-3xl font-semibold">Clinic</h1>
        <p className="text-slate-600">Choose your clinic to book an appointment or open your workspace.</p>
      </div>
      <ul className="grid gap-3 sm:grid-cols-2">
        {(clinics ?? []).map((c) => (
          <li key={c.slug}>
            <Link href={`/c/${c.slug}`} className="block rounded-xl border border-slate-200 bg-white p-5 shadow-sm hover:border-slate-400">
              <span className="mb-3 block h-1.5 w-10 rounded-full" style={{ background: /^#[0-9a-f]{6}$/i.test(c.branding?.primary_color) ? c.branding.primary_color : "#0f766e" }} />
              <span className="font-medium">{c.name}</span>
            </Link>
          </li>
        ))}
        {!clinics?.length && <li className="text-sm text-slate-500">No clinics yet. Run <code>npm run seed</code> to add the demo clinics.</li>}
      </ul>
      <p className="text-sm text-slate-600">
        {user ? <Link className="underline" href="/dashboard">Go to my clinics</Link> : <Link className="underline" href="/login">Sign in</Link>}
      </p>
    </main>
  );
}
