"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { createClient } from "@/lib/supabase/client";
import { Button, Field, inputClass } from "@/components/ui";

type Pending = { factorId: string; qr: string; secret: string };

/** Set up an authenticator app: show a QR code, then confirm with a first code. */
export function EnrollTotp() {
  const router = useRouter();
  const [pending, setPending] = useState<Pending | null>(null);
  const [code, setCode] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  async function start() {
    setBusy(true);
    setError("");
    const supabase = createClient();
    // Remove any half-finished set-up from before.
    const { data: list } = await supabase.auth.mfa.listFactors();
    for (const f of list?.all ?? []) {
      if (f.status === "unverified") await supabase.auth.mfa.unenroll({ factorId: f.id });
    }
    const { data, error } = await supabase.auth.mfa.enroll({ factorType: "totp", friendlyName: `Authenticator ${new Date().toISOString().slice(0, 16)}` });
    setBusy(false);
    if (error) return setError(error.message);
    setPending({ factorId: data.id, qr: data.totp.qr_code, secret: data.totp.secret });
  }

  async function confirm(e: React.FormEvent) {
    e.preventDefault();
    if (!pending) return;
    setBusy(true);
    setError("");
    const supabase = createClient();
    const { error } = await supabase.auth.mfa.challengeAndVerify({ factorId: pending.factorId, code: code.replace(/\s/g, "") });
    setBusy(false);
    if (error) return setError("That code didn't work. Check the time on your phone is correct, then try the newest code.");
    router.replace(`/account/security?ok=${encodeURIComponent("Two-factor sign-in is on. You'll be asked for a code each time you sign in.")}`);
    router.refresh();
  }

  if (!pending) {
    return (
      <div className="space-y-3">
        {error && <p className="text-sm text-red-700">{error}</p>}
        <Button onClick={start} disabled={busy}>{busy ? "Starting…" : "Set up two-factor sign-in"}</Button>
      </div>
    );
  }

  return (
    <form onSubmit={confirm} className="space-y-4">
      <ol className="list-decimal space-y-1 pl-5 text-sm text-slate-700">
        <li>Install an authenticator app on your phone (Google Authenticator, Microsoft Authenticator or Authy).</li>
        <li>In the app, tap <b>+</b> and scan this QR code.</li>
        <li>Type the 6-digit code the app shows.</li>
      </ol>
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src={pending.qr} alt="QR code to scan with your authenticator app" className="h-48 w-48 rounded border border-slate-200 bg-white p-2" />
      <p className="text-xs text-slate-500">
        Can&apos;t scan? Enter this key in the app instead: <code className="break-all font-mono">{pending.secret}</code>
      </p>
      <Field label="6-digit code">
        <input value={code} onChange={(e) => setCode(e.target.value)} inputMode="numeric" autoComplete="one-time-code" maxLength={7} required className={`${inputClass} max-w-40 text-center font-mono text-lg tracking-widest`} />
      </Field>
      {error && <p className="text-sm text-red-700">{error}</p>}
      <Button disabled={busy}>{busy ? "Checking…" : "Turn on"}</Button>
    </form>
  );
}
