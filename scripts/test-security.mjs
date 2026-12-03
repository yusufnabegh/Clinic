// Checks that the database security rules (Row Level Security) work:
// each role sees only what it should, and clinics never see each other's data.
//
// Run with:  npm run test:security   (after `npm run seed`)
import { createClient } from "@supabase/supabase-js";

const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
const key = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
let failures = 0;

async function as(email) {
  const c = createClient(url, key, { auth: { persistSession: false } });
  if (email) {
    const { error } = await c.auth.signInWithPassword({ email, password: "Password123!" });
    if (error) throw new Error(`sign in ${email}: ${error.message}`);
  }
  return c;
}
function expect(label, ok) {
  console.log(`${ok ? "  ✓" : "  ✗"} ${label}`);
  if (!ok) failures++;
}
const rows = async (q) => (await q).data ?? [];

const anon = await as(null);
const demoOwner = await as("owner@demo.test");
const demoReception = await as("receptionist@demo.test");
const demoAccountant = await as("accountant@demo.test");
const demoPatient = await as("patient@demo.test");
const sunriseOwner = await as("owner@sunrise.test");
const sunrisePatient = await as("patient@sunrise.test");

const demo = (await rows(anon.from("clinics").select().eq("slug", "demo")))[0];
const sunrise = (await rows(anon.from("clinics").select().eq("slug", "sunrise")))[0];

console.log("Visitors (not signed in)");
expect("can see clinic names for branded pages", !!demo && !!sunrise);
expect("cannot see any patients", (await rows(anon.from("patients").select())).length === 0);
expect("cannot see any appointments", (await rows(anon.from("appointments").select())).length === 0);

console.log("Tenant isolation");
const ownerPatients = await rows(demoOwner.from("patients").select("clinic_id"));
expect("Demo owner sees Demo patients", ownerPatients.length >= 3);
expect("Demo owner sees no Sunrise patients", ownerPatients.every((p) => p.clinic_id === demo.id));
const sunriseAppts = await rows(sunriseOwner.from("appointments").select("clinic_id"));
expect("Sunrise owner sees only Sunrise appointments", sunriseAppts.length > 0 && sunriseAppts.every((a) => a.clinic_id === sunrise.id));
const sunriseDoctor = (await rows(sunriseOwner.from("doctors").select()))[0];
expect("Demo receptionist cannot list Sunrise doctors",
  (await rows(demoReception.from("doctors").select().eq("clinic_id", sunrise.id))).length === 0);
expect("Demo receptionist gets no slots for a Sunrise doctor",
  (await rows(demoReception.rpc("available_slots", { p_doctor: sunriseDoctor.id, p_day: nextWorkday() }))).length === 0);
const demoPatientRec = (await rows(demoPatient.from("patients").select()))[0];
const sneaky = await sunriseOwner.from("patients").update({ full_name: "hacked" }).eq("id", demoPatientRec.id).select();
expect("Sunrise owner cannot edit a Demo patient", (sneaky.data ?? []).length === 0);

console.log("Patients");
expect("a patient sees only their own patient record", (await rows(demoPatient.from("patients").select())).length === 1);
const myAppts = await rows(demoPatient.from("appointments").select("patient_id"));
expect("a patient sees only their own appointments", myAppts.every((a) => a.patient_id === demoPatientRec.id));
const otherPatient = (await rows(demoOwner.from("patients").select().neq("id", demoPatientRec.id)))[0];
const doctor = (await rows(demoPatient.from("doctors").select()))[0];
const slots = await rows(demoPatient.rpc("available_slots", { p_doctor: doctor.id, p_day: nextWorkday() }));
expect("a patient can see free slots", slots.length > 0);
const forSomeoneElse = await demoPatient.rpc("book_appointment", {
  p_doctor: doctor.id, p_patient: otherPatient.id, p_starts_at: slots[0].starts_at,
});
expect("a patient cannot book for another patient", !!forSomeoneElse.error);
const direct = await demoPatient.from("appointments").insert({
  clinic_id: demo.id, doctor_id: doctor.id, patient_id: demoPatientRec.id,
  starts_at: "2030-01-01T03:00:00Z", ends_at: "2030-01-01T03:30:00Z",
});
expect("a patient cannot skip the booking rules with a direct insert", !!direct.error);
const booked = await demoPatient.rpc("book_appointment", {
  p_doctor: doctor.id, p_patient: demoPatientRec.id, p_starts_at: slots[0].starts_at, p_reason: "test",
});
expect("a patient can book a free slot for themself", !booked.error && !!booked.data);
const again = await demoReception.rpc("book_appointment", {
  p_doctor: doctor.id, p_patient: otherPatient.id, p_starts_at: slots[0].starts_at,
});
expect("the same slot cannot be booked twice", !!again.error);
const done = await demoPatient.rpc("set_appointment_status", { p_appointment: booked.data, p_status: "completed" });
expect("a patient cannot mark their visit completed", !!done.error);
const cancel = await demoPatient.rpc("set_appointment_status", { p_appointment: booked.data, p_status: "cancelled" });
expect("a patient can cancel their own visit", !cancel.error);
const move = await demoPatient.from("patients").update({ clinic_id: sunrise.id }).eq("id", demoPatientRec.id).select();
expect("a patient cannot move their record to another clinic", !!move.error || (move.data ?? []).length === 0);
expect("a Sunrise patient cannot see Demo doctors",
  (await rows(sunrisePatient.from("doctors").select().eq("clinic_id", demo.id))).length === 0);

console.log("Staff roles");
const rb = await demoReception.rpc("book_appointment", {
  p_doctor: doctor.id, p_patient: otherPatient.id, p_starts_at: slots[1].starts_at,
});
expect("a receptionist can book for any patient of the clinic", !rb.error);
if (rb.data) await demoReception.rpc("set_appointment_status", { p_appointment: rb.data, p_status: "cancelled" });
const acct = await demoAccountant.rpc("book_appointment", {
  p_doctor: doctor.id, p_patient: otherPatient.id, p_starts_at: slots[2].starts_at,
});
expect("an accountant cannot book appointments", !!acct.error);
expect("an accountant can view the schedule", (await rows(demoAccountant.from("appointments").select())).length > 0);
const promote = await demoReception.from("clinic_members").update({ role: "owner" }).eq("clinic_id", demo.id).select();
expect("a receptionist cannot change anyone's role", (promote.data ?? []).length === 0);
expect("the owner can read the audit log", (await rows(demoOwner.from("audit_log").select().limit(5))).length > 0);
expect("a receptionist cannot read the audit log", (await rows(demoReception.from("audit_log").select().limit(5))).length === 0);

function nextWorkday() {
  const d = new Date();
  do d.setUTCDate(d.getUTCDate() + 1); while (d.getUTCDay() > 4);
  return d.toISOString().slice(0, 10);
}

console.log(failures ? `\n${failures} check(s) FAILED` : "\nAll security checks passed.");
process.exit(failures ? 1 : 0);
