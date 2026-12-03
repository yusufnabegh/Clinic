/** Only allow redirects to pages on this site (stops "open redirect" tricks). */
export function safeNext(value: FormDataEntryValue | string | null | undefined, fallback = "/dashboard") {
  const s = typeof value === "string" ? value : "";
  return s.startsWith("/") && !s.startsWith("//") && !s.startsWith("/\\") ? s : fallback;
}

/** Adds ?ok=... or ?error=... to a path, keeping any #section at the end. */
export function withMessage(path: string, kind: "ok" | "error", message: string) {
  const [base, hash] = path.split("#");
  const sep = base.includes("?") ? "&" : "?";
  return `${base}${sep}${kind}=${encodeURIComponent(message)}${hash ? `#${hash}` : ""}`;
}
