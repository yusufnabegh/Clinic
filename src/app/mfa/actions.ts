"use server";

import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { safeNext } from "@/lib/redirect";

/** Second sign-in step: check the 6-digit code from the authenticator app. */
export async function verifyCode(formData: FormData) {
  const next = safeNext(formData.get("next"));
  const code = String(formData.get("code") ?? "").replace(/\s/g, "");
  const supabase = await createClient();
  const { data: factors } = await supabase.auth.mfa.listFactors();
  const factor = factors?.totp[0];
  if (!factor) redirect(next);

  const { error } = await supabase.auth.mfa.challengeAndVerify({ factorId: factor.id, code });
  if (error) redirect(`/mfa?next=${encodeURIComponent(next)}&error=${encodeURIComponent("That code didn't work. Check your app and try again.")}`);
  redirect(next);
}
