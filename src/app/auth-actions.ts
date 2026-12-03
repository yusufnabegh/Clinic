"use server";

import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { safeNext } from "@/lib/redirect";

function back(path: string, next: string, error: string): never {
  redirect(`${path}?next=${encodeURIComponent(next)}&error=${encodeURIComponent(error)}`);
}

export async function signIn(formData: FormData) {
  const next = safeNext(formData.get("next"));
  const supabase = await createClient();
  const { error } = await supabase.auth.signInWithPassword({
    email: String(formData.get("email") ?? "").trim(),
    password: String(formData.get("password") ?? ""),
  });
  if (error) {
    // Only say "wrong password" when that is really the problem, so other
    // issues (database not running, wrong keys) are visible.
    back("/login", next, error.code === "invalid_credentials"
      ? "Wrong email or password."
      : `Could not sign in: ${error.message}. Is the database running (npm run db:start)?`);
  }
  // Two-factor sign-in is on for this account: ask for the 6-digit code next.
  const { data: aal } = await supabase.auth.mfa.getAuthenticatorAssuranceLevel();
  if (aal?.currentLevel === "aal1" && aal.nextLevel === "aal2") redirect(`/mfa?next=${encodeURIComponent(next)}`);
  redirect(next);
}

export async function signUp(formData: FormData) {
  const next = safeNext(formData.get("next"));
  const fullName = String(formData.get("full_name") ?? "").trim();
  const password = String(formData.get("password") ?? "");
  if (!fullName) back("/signup", next, "Please enter your name.");
  if (password.length < 8) back("/signup", next, "Use a password of at least 8 characters.");

  const supabase = await createClient();
  const { data, error } = await supabase.auth.signUp({
    email: String(formData.get("email") ?? "").trim(),
    password,
    options: { data: { full_name: fullName, phone: String(formData.get("phone") ?? "").trim() } },
  });
  if (error) back("/signup", next, error.message);
  if (!data.session) {
    // Email confirmation is switched on (as it should be in production).
    redirect(`/login?next=${encodeURIComponent(next)}&ok=${encodeURIComponent("Check your email to confirm your account, then sign in.")}`);
  }
  redirect(next);
}

export async function signOut() {
  const supabase = await createClient();
  await supabase.auth.signOut();
  redirect("/");
}
