// Checks that the database security rules (Row Level Security) work:
// each role sees only what it should, and clinics never see each other's data.
//
// Run with:  npm run test:security   (after `npm run seed`)
import { createHmac } from "node:crypto";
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

console.log("Settings and working hours");
const slugChange = await demoOwner.from("clinics").update({ slug: "stolen" }).eq("id", demo.id);
expect("the owner cannot change the clinic's web address", !!slugChange.error);
const rename = await demoReception.from("clinics").update({ name: "Hacked" }).eq("id", demo.id).select();
expect("a receptionist cannot rename the clinic", !!rename.error || (rename.data ?? []).length === 0);
const badColor = await demoOwner.from("clinics").update({ branding: { primary_color: "red;}" } }).eq("id", demo.id);
expect("a broken colour value is refused", !!badColor.error);
const demoDoctor = await as("doctor@demo.test");
const myDoc = (await rows(demoDoctor.from("doctors").select().eq("clinic_id", demo.id).not("user_id", "is", null)))[0];
const otherDoc = (await rows(demoDoctor.from("doctors").select().eq("clinic_id", demo.id).is("user_id", null)))[0];
const myHours = await rows(demoDoctor.from("doctor_availability").select("weekday, start_time, end_time").eq("doctor_id", myDoc.id));
const hoursJson = myHours.map((h) => ({ weekday: h.weekday, start: h.start_time, end: h.end_time }));
expect("a doctor can set their own hours", !(await demoDoctor.rpc("set_doctor_hours", { p_doctor: myDoc.id, p_hours: hoursJson })).error);
expect("a doctor cannot set another doctor's hours",
  !!(await demoDoctor.rpc("set_doctor_hours", { p_doctor: otherDoc.id, p_hours: [{ weekday: 1, start: "01:00", end: "02:00" }] })).error);
expect("a receptionist cannot set a doctor's hours",
  !!(await demoReception.rpc("set_doctor_hours", { p_doctor: myDoc.id, p_hours: [] })).error);
expect("the doctor's hours are unchanged after the refused attempts",
  (await rows(demoOwner.from("doctor_availability").select().eq("doctor_id", myDoc.id))).length === myHours.length &&
  (await rows(demoOwner.from("doctor_availability").select().eq("doctor_id", otherDoc.id))).length === 5);

const admin = createClient(url, process.env.SUPABASE_SECRET_KEY, { auth: { persistSession: false } });
console.log("Two-factor sign-in");
const nurse = await as("nurse@demo.test");
// Set up 2FA for the nurse, as the app does.
const { data: oldFactors } = await nurse.auth.mfa.listFactors();
for (const f of oldFactors?.all ?? []) await admin.auth.admin.mfa.deleteFactor({ id: f.id, userId: f.user_id ?? (await nurse.auth.getUser()).data.user.id });
const enrolled = await nurse.auth.mfa.enroll({ factorType: "totp", friendlyName: "test" });
const verified = await nurse.auth.mfa.challengeAndVerify({ factorId: enrolled.data.id, code: totp(enrolled.data.totp.secret) });
expect("a user can turn on two-factor sign-in", !verified.error);
expect("…and then sees clinic data", (await rows(nurse.from("patients").select())).length > 0);
const nursePasswordOnly = await as("nurse@demo.test");
expect("with 2FA on, a password-only sign-in sees no patients", (await rows(nursePasswordOnly.from("patients").select())).length === 0);
expect("…and no appointments", (await rows(nursePasswordOnly.from("appointments").select())).length === 0);
expect("…and cannot book",
  !!(await nursePasswordOnly.rpc("book_appointment", { p_doctor: doctor.id, p_patient: otherPatient.id, p_starts_at: slots[3].starts_at })).error);
await nursePasswordOnly.auth.mfa.challengeAndVerify({ factorId: enrolled.data.id, code: totp(enrolled.data.totp.secret) });
expect("after entering the code, the same session sees patients again", (await rows(nursePasswordOnly.from("patients").select())).length > 0);

const requireOn = await demoOwner.from("clinics").update({ settings: { ...demo.settings, require_staff_2fa: true } }).eq("id", demo.id);
expect("an owner without 2FA cannot switch on 'require 2FA for staff'", !!requireOn.error);
await admin.from("clinics").update({ settings: { ...demo.settings, require_staff_2fa: true } }).eq("id", demo.id);
const accountant2 = await as("accountant@demo.test");
expect("when the clinic requires 2FA, staff without it see nothing", (await rows(accountant2.from("appointments").select())).length === 0);
expect("…but patients are not affected", (await rows(demoPatient.from("appointments").select())).length > 0);
expect("…and staff who used their code still work", (await rows(nurse.from("patients").select())).length > 0);
await admin.from("clinics").update({ settings: demo.settings }).eq("id", demo.id);
const unenroll = await nurse.auth.mfa.unenroll({ factorId: enrolled.data.id });
expect("a user can turn 2FA off again (from a session that used the code)", !unenroll.error);

console.log("Adding a doctor from the Team page");
{
  const email = `newdoc${Date.now()}@demo.test`;
  const fresh = createClient(url, key, { auth: { persistSession: false } });
  await fresh.auth.signUp({ email, password: "Password123!", options: { data: { full_name: "Sara Ali" } } });
  const added = await demoOwner.rpc("add_clinic_member", { p_clinic: demo.id, p_email: email, p_role: "doctor" });
  expect("making someone a Doctor creates their doctor profile", !added.error && !!added.data);
  const newDoc = (await rows(demoPatient.from("doctors").select("id, display_name").eq("id", added.data)))[0];
  expect("…named after them and visible to patients for booking", newDoc?.display_name === "Dr. Sara Ali");
  expect("…with default working hours, so there are free times",
    (await rows(demoPatient.rpc("available_slots", { p_doctor: added.data, p_day: nextWorkday() }))).length > 0);
  const again = await demoOwner.rpc("add_clinic_member", { p_clinic: demo.id, p_email: email, p_role: "doctor" });
  expect("adding them again doesn't create a second profile", again.data === added.data);
  const notOwner = await demoReception.rpc("add_clinic_member", { p_clinic: demo.id, p_email: email, p_role: "owner" });
  expect("a receptionist cannot add team members", !!notOwner.error);
  const userId = (await admin.from("doctors").select("user_id").eq("id", added.data).single()).data.user_id;
  await admin.from("doctors").delete().eq("id", added.data);
  await admin.auth.admin.deleteUser(userId);
}

console.log("New sign-ups wait for the owner");
{
  const email = `newperson${Date.now()}@demo.test`;
  const person = createClient(url, key, { auth: { persistSession: false } });
  await person.auth.signUp({ email, password: "Password123!", options: { data: { full_name: "New Person" } } });
  const me = (await person.auth.getUser()).data.user;
  const myCode = (await rows(person.from("profiles").select("access_code").eq("id", me.id)))[0]?.access_code;
  expect("every new account gets a personal code", /^[A-Z0-9]{6}$/.test(myCode ?? ""));
  expect("the old 'join straight away' function is gone",
    !!(await person.rpc("join_clinic_as_patient", { p_clinic_slug: "demo", p_full_name: "x" })).error);
  const selfJoin = await person.from("clinic_members").insert({ clinic_id: demo.id, user_id: me.id, role: "patient" });
  expect("a new account cannot add itself to a clinic", !!selfJoin.error);
  const req = await person.rpc("request_clinic_access", { p_clinic_slug: "demo", p_full_name: "New Person", p_phone: "0100" });
  expect("a new account can ask for access", !req.error && req.data === "pending");
  expect("…but sees no doctors while waiting", (await rows(person.from("doctors").select())).length === 0);
  expect("…and no free times", (await rows(person.rpc("available_slots", { p_doctor: doctor.id, p_day: nextWorkday() }))).length === 0);
  const forgedRequest = await person.from("access_requests").update({ status: "approved" }).eq("user_id", me.id).select();
  expect("…and cannot approve itself", !!forgedRequest.error || (forgedRequest.data ?? []).length === 0);
  const codeChange = await person.from("profiles").update({ access_code: "AAAAAA" }).eq("id", me.id);
  expect("…and cannot change its code", !!codeChange.error);
  const reqRow = (await rows(demoOwner.from("access_requests").select("id, user_id").eq("user_id", me.id)))[0];
  expect("the owner sees the waiting person", !!reqRow);
  expect("…with their code", (await rows(demoOwner.from("profiles").select("access_code").eq("id", me.id)))[0]?.access_code === myCode);
  expect("Sunrise's owner does not see Demo's waiting list", (await rows(sunriseOwner.from("access_requests").select().eq("user_id", me.id))).length === 0);
  expect("a receptionist cannot approve people",
    !!(await demoReception.rpc("decide_access_request", { p_request: reqRow.id, p_approve: true, p_role: "patient" })).error);
  const approve = await demoOwner.rpc("decide_access_request", { p_request: reqRow.id, p_approve: true, p_role: "patient" });
  expect("the owner can approve them as a patient", !approve.error);
  expect("…and then they have their own patient record", (await rows(person.from("patients").select())).length === 1);
  expect("…and can see doctors to book", (await rows(person.from("doctors").select())).length > 0);
  const twice = await demoOwner.rpc("decide_access_request", { p_request: reqRow.id, p_approve: true, p_role: "owner" });
  expect("a request can't be approved twice", !!twice.error);
  await admin.auth.admin.deleteUser(me.id).catch(() => {});
}

console.log("Medical records");
const recPatient = demoPatientRec;
const demoNurse = await as("nurse@demo.test");
expect("a doctor can read visit notes", (await rows(demoDoctor.from("visit_notes").select().eq("patient_id", recPatient.id))).length > 0);
expect("a nurse can read visit notes", (await rows(demoNurse.from("visit_notes").select().eq("patient_id", recPatient.id))).length > 0);
expect("a receptionist cannot read visit notes", (await rows(demoReception.from("visit_notes").select())).length === 0);
expect("an accountant cannot read medical history", (await rows(demoAccountant.from("medical_histories").select())).length === 0);
expect("a receptionist cannot read prescriptions", (await rows(demoReception.from("prescriptions").select())).length === 0);
expect("Sunrise's owner cannot read Demo's notes", (await rows(sunriseOwner.from("visit_notes").select().eq("clinic_id", demo.id))).length === 0);
expect("a patient can read their own prescriptions", (await rows(demoPatient.from("prescriptions").select())).length > 0);
expect("a patient can read their own history", (await rows(demoPatient.from("medical_histories").select())).length === 1);
expect("a patient cannot read visit notes", (await rows(demoPatient.from("visit_notes").select())).length === 0);
const doctorUser = (await demoDoctor.auth.getUser()).data.user;
const nurseUser = (await demoNurse.auth.getUser()).data.user;
const newNote = await demoNurse.from("visit_notes").insert({ clinic_id: demo.id, patient_id: recPatient.id, author_id: nurseUser.id, findings: "BP 120/80" }).select().single();
expect("a nurse can add a visit note", !newNote.error);
const fakeAuthor = await demoNurse.from("visit_notes").insert({ clinic_id: demo.id, patient_id: recPatient.id, author_id: doctorUser.id, findings: "signed as someone else" });
expect("nobody can write a note in someone else's name", !!fakeAuthor.error);
const editNote = await demoDoctor.from("visit_notes").update({ diagnosis: "changed" }).eq("id", newNote.data.id).select();
expect("visit notes cannot be edited", !!editNote.error || (editNote.data ?? []).length === 0);
const delNote = await demoOwner.from("visit_notes").delete().eq("id", newNote.data.id).select();
expect("visit notes cannot be deleted", !!delNote.error || (delNote.data ?? []).length === 0);
const nurseRx = await demoNurse.from("prescriptions").insert({ clinic_id: demo.id, patient_id: recPatient.id, prescribed_by: nurseUser.id, medication: "X" });
expect("a nurse cannot write prescriptions", !!nurseRx.error);
const doctorRx = await demoDoctor.from("prescriptions").insert({ clinic_id: demo.id, patient_id: recPatient.id, prescribed_by: doctorUser.id, medication: "Ibuprofen", dosage: "400 mg" });
expect("a doctor can write prescriptions", !doctorRx.error);
const sunrisePatientId = (await rows(sunriseOwner.from("patients").select("id").limit(1)))[0].id;
const crossRx = await demoDoctor.from("prescriptions").insert({ clinic_id: demo.id, patient_id: sunrisePatientId, prescribed_by: doctorUser.id, medication: "X" });
expect("a prescription cannot point at another clinic's patient", !!crossRx.error);

console.log("Billing");
const accUser = (await demoAccountant.auth.getUser()).data.user;
expect("a doctor cannot see invoices", (await rows(demoDoctor.from("invoices").select())).length === 0);
expect("the accountant sees invoices", (await rows(demoAccountant.from("invoices").select())).length > 0);
expect("Sunrise's accountant sees only Sunrise invoices",
  (await rows((await as("accountant@sunrise.test")).from("invoices").select("clinic_id"))).every((i) => i.clinic_id === sunrise.id));
const inv = await demoAccountant.from("invoices").insert({ clinic_id: demo.id, patient_id: recPatient.id }).select().single();
expect("the accountant can create an invoice", !inv.error);
expect("a patient cannot see a draft invoice", (await rows(demoPatient.from("invoices").select().eq("id", inv.data.id))).length === 0);
const emptyIssue = await demoAccountant.from("invoices").update({ status: "issued" }).eq("id", inv.data.id);
expect("an empty invoice cannot be issued", !!emptyIssue.error);
await demoAccountant.from("invoice_items").insert({ invoice_id: inv.data.id, clinic_id: demo.id, description: "Consultation", quantity: 1, unit_price: 300 });
const issued = await demoAccountant.from("invoices").update({ status: "issued" }).eq("id", inv.data.id).select().single();
expect("issuing gives the invoice a number", !issued.error && issued.data.number > 0);
const lateItem = await demoAccountant.from("invoice_items").insert({ invoice_id: inv.data.id, clinic_id: demo.id, description: "Extra", quantity: 1, unit_price: 50 });
expect("an issued invoice's lines cannot be changed", !!lateItem.error);
const reDraft = await demoAccountant.from("invoices").update({ status: "draft" }).eq("id", inv.data.id);
expect("an issued invoice cannot go back to draft", !!reDraft.error);
expect("the patient can see their issued invoice", (await rows(demoPatient.from("invoices").select().eq("id", inv.data.id))).length === 1);
const overpay = await demoReception.from("payments").insert({ invoice_id: inv.data.id, clinic_id: demo.id, amount: 301, received_by: (await demoReception.auth.getUser()).data.user.id });
expect("a payment above the amount owed is refused", !!overpay.error);
const pay = await demoReception.from("payments").insert({ invoice_id: inv.data.id, clinic_id: demo.id, amount: 300, method: "card", received_by: (await demoReception.auth.getUser()).data.user.id });
expect("the receptionist can take a payment", !pay.error);
const totalsRow = (await rows(demoAccountant.from("invoice_totals").select().eq("invoice_id", inv.data.id)))[0];
expect("the invoice shows as fully paid", Number(totalsRow?.total) === 300 && Number(totalsRow?.paid) === 300);
const voidPaid = await demoAccountant.from("invoices").update({ status: "void" }).eq("id", inv.data.id);
expect("a paid invoice cannot be voided", !!voidPaid.error);
const nursePay = await demoNurse.from("payments").insert({ invoice_id: inv.data.id, clinic_id: demo.id, amount: 1, received_by: nurseUser.id });
expect("a nurse cannot take payments", !!nursePay.error);
const delInv = await demoOwner.from("invoices").delete().eq("id", inv.data.id).select();
expect("invoices cannot be deleted", !!delInv.error || (delInv.data ?? []).length === 0);
const recepPrice = await demoReception.from("services").insert({ clinic_id: demo.id, name: "Free stuff", price: 0 });
expect("a receptionist cannot change the price list", !!recepPrice.error);
const accPrice = await demoAccountant.from("services").insert({ clinic_id: demo.id, name: `Test service ${Date.now()}`, price: 10 }).select().single();
expect("the accountant can add to the price list", !accPrice.error);
if (accPrice.data) await demoAccountant.from("services").delete().eq("id", accPrice.data.id);
void accUser;

// The 6-digit code an authenticator app would show right now.
function totp(base32) {
  const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
  let bits = "";
  for (const ch of base32.replace(/=+$/, "").toUpperCase()) bits += alphabet.indexOf(ch).toString(2).padStart(5, "0");
  const key = Buffer.from(bits.match(/.{8}/g).map((b) => parseInt(b, 2)));
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(Math.floor(Date.now() / 30000)));
  const h = createHmac("sha1", key).update(counter).digest();
  const o = h[h.length - 1] & 15;
  return String((h.readUInt32BE(o) & 0x7fffffff) % 1_000_000).padStart(6, "0");
}

function nextWorkday() {
  const d = new Date();
  do d.setUTCDate(d.getUTCDate() + 1); while (d.getUTCDay() > 4);
  return d.toISOString().slice(0, 10);
}

console.log(failures ? `\n${failures} check(s) FAILED` : "\nAll security checks passed.");
process.exit(failures ? 1 : 0);
