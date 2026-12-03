// Creates (or updates) .env.local with the keys of your LOCAL Supabase database,
// so you don't have to copy them by hand.
//
// Run with:  npm run setup:env    (after `npm run db:start`)
import { execSync } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";

let raw;
try {
  // A plain command string runs through the system shell, which works on Windows, Mac and Linux.
  raw = execSync("npx supabase@3.5.0 status -o json", { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
} catch (e) {
  console.error("Could not read the local database's keys. Is it running?");
  console.error("Open Docker Desktop, run `npm run db:start`, then try `npm run setup:env` again.");
  if (e.stderr) console.error(String(e.stderr).trim());
  process.exit(1);
}

let status;
try {
  status = JSON.parse(raw.slice(raw.indexOf("{"), raw.lastIndexOf("}") + 1));
} catch {
  console.error("Unexpected output from `supabase status`:\n" + raw);
  process.exit(1);
}

const values = {
  NEXT_PUBLIC_SUPABASE_URL: status.API_URL,
  NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: status.PUBLISHABLE_KEY ?? status.ANON_KEY,
  SUPABASE_SECRET_KEY: status.SECRET_KEY ?? status.SERVICE_ROLE_KEY,
};
const missing = Object.entries(values).filter(([, v]) => !v).map(([k]) => k);
if (missing.length) {
  console.error(`The database did not report: ${missing.join(", ")}. Is it fully started?`);
  process.exit(1);
}

// Keep any other lines already in .env.local; replace only these three.
const file = ".env.local";
const kept = existsSync(file)
  ? readFileSync(file, "utf8").split(/\r?\n/).filter((l) => l.trim() && !Object.keys(values).some((k) => l.startsWith(k + "=")))
  : ["# Local development settings. Created by `npm run setup:env`. Never commit this file."];
writeFileSync(file, [...kept, ...Object.entries(values).map(([k, v]) => `${k}=${v}`)].join("\n") + "\n");

console.log(`✓ Wrote ${file} with your local database's address and keys.`);
console.log("  Next: `npm run seed`, then `npm run dev`. (If `npm run dev` is already running, stop it with Ctrl + C and start it again.)");
