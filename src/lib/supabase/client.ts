import { createBrowserClient } from "@supabase/ssr";

/** A Supabase client for code that runs in the browser (Client Components). */
export function createClient() {
  return createBrowserClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!,
  );
}
