// Fills your LOCAL database with two demo clinics, staff for every role,
// patients, doctors' working hours and a few appointments.
//
// Run with:  npm run seed
// It is safe to run more than once.
import { createClient } from "@supabase/supabase-js";

const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
const secret = process.env.SUPABASE_SECRET_KEY;
if (!url || !secret) {
  console.error("Missing NEXT_PUBLIC_SUPABASE_URL or SUPABASE_SECRET_KEY in .env.local");
  process.exit(1);
}
if (!/^https?:\/\/(127\.0\.0\.1|localhost)/.test(url) && !process.argv.includes("--allow-remote")) {
  console.error(`Refusing to seed ${url}: this script is for local/demo databases only.`);
  console.error("If this really is your demo project, add --allow-remote.");
  process.exit(1);
}

// The secret key bypasses Row Level Security. Only ever use it in scripts like this one.
const db = createClient(url, secret, { auth: { persistSession: false } });
const PASSWORD = "Password123!";

function check(result, what) {
  if (result.error) throw new Error(`${what}: ${result.error.message}`);
  return result.data;
}

async function ensureUser(email, fullName) {
  const created = await db.auth.admin.createUser({
    email,
    password: PASSWORD,
    email_confirm: true,
    user_metadata: { full_name: fullName },
  });
  if (!created.error) return created.data.user.id;
  // Already exists: find it.
  for (let page = 1; ; page++) {
    const { users } = check(await db.auth.admin.listUsers({ page, perPage: 200 }), "listUsers");
    const found = users.find((u) => u.email === email);
    if (found) return found.id;
    if (users.length < 200) throw new Error(`Could not create or find ${email}: ${created.error.message}`);
  }
}

async function upsert(table, rows, onConflict) {
  return check(await db.from(table).upsert(rows, { onConflict }).select(), `upsert ${table}`);
}

async function seedClinic({ slug, name, color, domain, doctors, extraPatients }) {
  const [clinic] = await upsert(
    "clinics",
    [{ slug, name, branding: { primary_color: color }, settings: { timezone: "Africa/Cairo", currency: "EGP" } }],
    "slug",
  );

  const roles = ["owner", "doctor", "receptionist", "nurse", "accountant", "patient"];
  const users = {};
  for (const role of roles) {
    const email = `${role}@${domain}`;
    users[role] = await ensureUser(email, `${name} ${role[0].toUpperCase()}${role.slice(1)}`);
    await upsert("clinic_members", [{ clinic_id: clinic.id, user_id: users[role], role }], "clinic_id,user_id");
  }

  // Doctors (matched by name so re-running does not duplicate them).
  // The first one is linked to the doctor@ login.
  const doctorRows = [];
  for (const [i, d] of doctors.entries()) {
    const row = { clinic_id: clinic.id, user_id: i === 0 ? users.doctor : null, ...d };
    const existing = check(
      await db.from("doctors").select().eq("clinic_id", clinic.id).eq("display_name", d.display_name),
      "find doctor",
    );
    const saved = existing.length
      ? check(await db.from("doctors").update(row).eq("id", existing[0].id).select(), "update doctor")
      : check(await db.from("doctors").insert(row).select(), "insert doctor");
    doctorRows.push(saved[0]);
  }

  // Working hours: Sunday to Thursday, 09:00-17:00 (clinic local time).
  for (const doc of doctorRows) {
    check(await db.from("doctor_availability").delete().eq("doctor_id", doc.id), "clear availability");
    check(
      await db.from("doctor_availability").insert(
        [0, 1, 2, 3, 4].map((weekday) => ({
          clinic_id: clinic.id, doctor_id: doc.id, weekday, start_time: "09:00", end_time: "17:00",
        })),
      ),
      "insert availability",
    );
  }

  // Patients: one with a login, others added by the front desk.
  const [me] = await upsert(
    "patients",
    [{ clinic_id: clinic.id, user_id: users.patient, full_name: `${name} Patient`, phone: "+20 100 000 0000" }],
    "clinic_id,user_id",
  );
  const existingWalkIns = check(
    await db.from("patients").select("full_name").eq("clinic_id", clinic.id).is("user_id", null),
    "find walk-ins",
  ).map((p) => p.full_name);
  const toAdd = extraPatients.filter((n) => !existingWalkIns.includes(n));
  if (toAdd.length) {
    check(await db.from("patients").insert(toAdd.map((full_name) => ({ clinic_id: clinic.id, full_name }))), "insert patients");
  }

  // A sample appointment on the next working day at 10:00 Cairo time.
  const day = new Date();
  do day.setUTCDate(day.getUTCDate() + 1); while (day.getUTCDay() > 4);
  const ymd = day.toISOString().slice(0, 10);
  const startsAt = new Date(`${ymd}T10:00:00+02:00`); // Cairo is UTC+2 (UTC+3 in summer time)
  const endsAt = new Date(startsAt.getTime() + doctorRows[0].slot_minutes * 60_000);
  const clash = check(
    await db.from("appointments").select("id").eq("doctor_id", doctorRows[0].id)
      .eq("starts_at", startsAt.toISOString()),
    "find appointment",
  );
  if (!clash.length) {
    check(
      await db.from("appointments").insert({
        clinic_id: clinic.id, doctor_id: doctorRows[0].id, patient_id: me.id,
        starts_at: startsAt.toISOString(), ends_at: endsAt.toISOString(), reason: "Check-up",
      }),
      "insert appointment",
    );
  }
  // Price list.
  const existingServices = check(await db.from("services").select("name").eq("clinic_id", clinic.id), "find services").map((x) => x.name);
  const prices = [["Consultation", 400], ["Follow-up visit", 200], ["Blood test", 250], ["Dressing", 100]];
  const newServices = prices.filter(([n]) => !existingServices.includes(n));
  if (newServices.length) {
    check(await db.from("services").insert(newServices.map(([n, price]) => ({ clinic_id: clinic.id, name: n, price }))), "insert services");
  }

  // A medical record for the patient with a login: history, one past visit, a prescription.
  const hasNotes = check(await db.from("visit_notes").select("id").eq("patient_id", me.id).limit(1), "find notes").length > 0;
  if (!hasNotes) {
    check(await db.from("medical_histories").upsert({
      patient_id: me.id, clinic_id: clinic.id, allergies: "Penicillin", chronic_conditions: "Mild asthma",
      current_medications: "Salbutamol inhaler when needed",
    }), "insert history");
    const [note] = check(await db.from("visit_notes").insert({
      clinic_id: clinic.id, patient_id: me.id, author_id: users.doctor,
      complaint: "Sore throat and fever for 2 days", findings: "Temperature 38.2 °C, red throat",
      diagnosis: "Viral pharyngitis", plan: "Rest, fluids, paracetamol. Come back if not better in 5 days.",
    }).select(), "insert note");
    check(await db.from("prescriptions").insert({
      clinic_id: clinic.id, patient_id: me.id, visit_note_id: note.id, prescribed_by: users.doctor,
      medication: "Paracetamol", dosage: "500 mg", frequency: "Every 6 hours if needed", duration: "5 days", instructions: "After meals",
    }), "insert prescription");

    // An issued invoice for that visit, half paid.
    const [inv] = check(await db.from("invoices").insert({ clinic_id: clinic.id, patient_id: me.id, created_by: users.accountant }).select(), "insert invoice");
    check(await db.from("invoice_items").insert([
      { invoice_id: inv.id, clinic_id: clinic.id, description: "Consultation", quantity: 1, unit_price: 400 },
      { invoice_id: inv.id, clinic_id: clinic.id, description: "Blood test", quantity: 1, unit_price: 250 },
    ]), "insert items");
    check(await db.from("invoices").update({ status: "issued" }).eq("id", inv.id), "issue invoice");
    check(await db.from("payments").insert({ invoice_id: inv.id, clinic_id: clinic.id, amount: 400, method: "cash", received_by: users.receptionist }), "insert payment");
  }

  // Someone who signed up and is waiting for the owner's approval.
  const waitingId = await ensureUser(`waiting@${domain}`, "Omar Waiting");
  const isMember = check(await db.from("clinic_members").select("id").eq("clinic_id", clinic.id).eq("user_id", waitingId), "find waiting member").length > 0;
  if (!isMember) {
    await upsert("access_requests", [{ clinic_id: clinic.id, user_id: waitingId, full_name: "Omar Waiting", phone: "+20 111 222 3333" }], "clinic_id,user_id");
  }

  console.log(`  ✓ ${name}  (/c/${slug})  logins: ${roles.map((r) => `${r}@${domain}`).join(", ")}, waiting@${domain} (not approved yet)`);
}

console.log("Seeding demo data...");
await seedClinic({
  slug: "demo",
  name: "Demo Clinic",
  color: "#0f766e",
  domain: "demo.test",
  doctors: [
    { display_name: "Dr. Mona Hassan", specialty: "General practice", slot_minutes: 30 },
    { display_name: "Dr. Karim Adel", specialty: "Pediatrics", slot_minutes: 20 },
  ],
  extraPatients: ["Ahmed Samir", "Laila Fawzy"],
});
await seedClinic({
  slug: "sunrise",
  name: "Sunrise Clinic",
  color: "#b45309",
  domain: "sunrise.test",
  doctors: [{ display_name: "Dr. Omar Nabil", specialty: "Dermatology", slot_minutes: 30 }],
  extraPatients: ["Yara Mostafa"],
});
console.log(`Done. Every demo login uses the password: ${PASSWORD}`);
