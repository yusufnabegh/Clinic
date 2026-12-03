"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { withMessage } from "@/lib/redirect";
import { createClient } from "@/lib/supabase/server";
import { CURRENCIES } from "@/lib/clinic";

// Billing. The database decides who may do each step (owner, accountant,
// receptionist) and enforces the rules: issued invoices are locked, and a
// payment can't be more than what is still owed.

function go(path: string, kind: "ok" | "error", message: string): never {
  redirect(withMessage(path, kind, message));
}
const text = (f: FormData, k: string) => String(f.get(k) ?? "").trim();
const money = (v: string) => Math.round(Number(v.replace(",", ".")) * 100) / 100;

async function getClinicRow(slug: string) {
  const supabase = await createClient();
  const { data } = await supabase.from("clinics").select("id, settings").eq("slug", slug).single();
  return { supabase, clinic: data as { id: string; settings: { currency?: string } } | null };
}

export async function createInvoice(slug: string, formData: FormData) {
  const { supabase, clinic } = await getClinicRow(slug);
  const patientId = text(formData, "patient_id");
  const back = `/c/${slug}/billing/new?patient=${encodeURIComponent(patientId)}`;
  if (!clinic) go(back, "error", "Clinic not found.");
  if (!patientId) go(back, "error", "Please choose a patient.");

  // Lines from the price list...
  const { data: services } = await supabase.from("services").select("id, name, price").eq("clinic_id", clinic.id);
  const items: { service_id: string | null; description: string; quantity: number; unit_price: number }[] = [];
  for (const s of services ?? []) {
    if (formData.get(`svc_${s.id}`) === "on") {
      items.push({ service_id: s.id, description: s.name, quantity: Math.max(1, Number(formData.get(`qty_${s.id}`)) || 1), unit_price: Number(s.price) });
    }
  }
  // ...and any typed-in lines.
  for (let n = 0; n < 3; n++) {
    const description = text(formData, `desc_${n}`);
    const price = text(formData, `price_${n}`);
    if (!description && !price) continue;
    if (!description || Number.isNaN(money(price)) || money(price) < 0) go(back, "error", "Each extra line needs a description and a price.");
    items.push({ service_id: null, description, quantity: 1, unit_price: money(price) });
  }
  if (!items.length) go(back, "error", "Add at least one item.");

  const currency = CURRENCIES.includes(clinic.settings?.currency ?? "") ? clinic.settings.currency : "EGP";
  const { data: invoice, error } = await supabase
    .from("invoices")
    .insert({ clinic_id: clinic.id, patient_id: patientId, appointment_id: text(formData, "appointment_id") || null, currency, notes: text(formData, "notes") || null })
    .select("id")
    .single();
  if (error) go(back, "error", "Could not create the invoice: " + error.message);

  const { error: itemsError } = await supabase.from("invoice_items").insert(items.map((i) => ({ ...i, invoice_id: invoice.id, clinic_id: clinic.id })));
  if (itemsError) go(`/c/${slug}/billing/${invoice.id}`, "error", "Some items could not be added: " + itemsError.message);

  if (formData.get("issue") === "1") {
    const { error: issueError } = await supabase.from("invoices").update({ status: "issued" }).eq("id", invoice.id);
    if (issueError) go(`/c/${slug}/billing/${invoice.id}`, "error", issueError.message);
    go(`/c/${slug}/billing/${invoice.id}`, "ok", "Invoice issued.");
  }
  go(`/c/${slug}/billing/${invoice.id}`, "ok", "Draft saved. Check it, then issue it.");
}

export async function setInvoiceStatus(slug: string, invoiceId: string, status: "issued" | "void") {
  const supabase = await createClient();
  const back = `/c/${slug}/billing/${invoiceId}`;
  const { data, error } = await supabase.from("invoices").update({ status }).eq("id", invoiceId).select("id");
  if (error) go(back, "error", error.message);
  if (!data?.length) go(back, "error", "You are not allowed to change this invoice.");
  revalidatePath(`/c/${slug}/billing`);
  go(back, "ok", status === "issued" ? "Invoice issued. It can no longer be changed." : "Invoice voided.");
}

export async function addItem(slug: string, invoiceId: string, formData: FormData) {
  const { supabase, clinic } = await getClinicRow(slug);
  const back = `/c/${slug}/billing/${invoiceId}`;
  const description = text(formData, "description");
  const price = money(text(formData, "unit_price"));
  if (!description || Number.isNaN(price) || price < 0) go(back, "error", "Each line needs a description and a price.");
  const { error } = await supabase.from("invoice_items").insert({
    invoice_id: invoiceId, clinic_id: clinic?.id, description, unit_price: price,
    quantity: Math.max(1, Number(formData.get("quantity")) || 1),
  });
  if (error) go(back, "error", error.message);
  go(back, "ok", "Line added.");
}

export async function removeItem(slug: string, invoiceId: string, formData: FormData) {
  const supabase = await createClient();
  const back = `/c/${slug}/billing/${invoiceId}`;
  const { error } = await supabase.from("invoice_items").delete().eq("id", text(formData, "item"));
  if (error) go(back, "error", error.message);
  go(back, "ok", "Line removed.");
}

export async function recordPayment(slug: string, invoiceId: string, formData: FormData) {
  const { supabase, clinic } = await getClinicRow(slug);
  const back = `/c/${slug}/billing/${invoiceId}`;
  const amount = money(text(formData, "amount"));
  if (!(amount > 0)) go(back, "error", "Enter an amount above zero.");
  const { data: { user } } = await supabase.auth.getUser();
  const { error } = await supabase.from("payments").insert({
    invoice_id: invoiceId, clinic_id: clinic?.id, amount, received_by: user?.id,
    method: text(formData, "method") || "cash", reference: text(formData, "reference") || null,
  });
  if (error) go(back, "error", error.message);
  revalidatePath(`/c/${slug}/billing`);
  go(back, "ok", "Payment recorded.");
}

export async function addService(slug: string, formData: FormData) {
  const { supabase, clinic } = await getClinicRow(slug);
  const back = `/c/${slug}/billing#prices`;
  const price = money(text(formData, "price"));
  if (!text(formData, "name") || Number.isNaN(price) || price < 0) go(back, "error", "Enter a name and a price.");
  const { error } = await supabase.from("services").insert({ clinic_id: clinic?.id, name: text(formData, "name"), price });
  if (error) go(back, "error", error.message);
  go(back, "ok", "Added to the price list.");
}

export async function updateService(slug: string, serviceId: string, formData: FormData) {
  const supabase = await createClient();
  const back = `/c/${slug}/billing#prices`;
  const price = money(text(formData, "price"));
  if (Number.isNaN(price) || price < 0) go(back, "error", "Enter a valid price.");
  const { error } = await supabase.from("services").update({ price, active: formData.get("active") === "on" }).eq("id", serviceId);
  if (error) go(back, "error", error.message);
  go(back, "ok", "Price list updated.");
}
