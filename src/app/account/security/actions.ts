"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";

/** Turn off two-factor sign-in. Supabase only allows this from a session that already used the code. */
export async function removeFactor(formData: FormData) {
  const supabase = await createClient();
  const { error } = await supabase.auth.mfa.unenroll({ factorId: String(formData.get("factor") ?? "") });
  if (error) redirect(`/account/security?error=${encodeURIComponent(error.message)}`);
  // Refresh the session so it no longer says "signed in with a code".
  await supabase.auth.refreshSession();
  revalidatePath("/account/security");
  redirect(`/account/security?ok=${encodeURIComponent("Two-factor sign-in is now off.")}`);
}
