/** Only allow redirects to pages on this site (stops "open redirect" tricks). */
export function safeNext(value: FormDataEntryValue | string | null | undefined, fallback = "/dashboard") {
  const s = typeof value === "string" ? value : "";
  return s.startsWith("/") && !s.startsWith("//") && !s.startsWith("/\\") ? s : fallback;
}
