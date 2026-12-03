import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { BILLING, clinicTimeZone, formatMoney, getClinic, getRole } from "@/lib/clinic";
import { createClient } from "@/lib/supabase/server";
import { formatDateTime } from "@/lib/time";
import { Button, Card, Field, InvoiceState, Notice, inputClass } from "@/components/ui";
import { PrintButton } from "@/components/print-button";
import { addItem, recordPayment, removeItem, setInvoiceStatus } from "../actions";

const METHODS = { cash: "Cash", card: "Card", bank_transfer: "Bank transfer", mobile_wallet: "Mobile wallet", insurance: "Insurance" } as const;

// One invoice. Billing staff can edit drafts, issue, take payments and void.
// Patients can view (and print) their own issued invoices.
export default async function InvoicePage({ params, searchParams }: PageProps<"/c/[slug]/billing/[id]">) {
  const { slug, id } = await params;
  const sp = await searchParams;
  const clinic = await getClinic(slug);
  const role = await getRole(clinic.id);
  if (!role) redirect(`/c/${slug}`);
  const staff = BILLING.includes(role);
  if (!staff && role !== "patient") redirect(`/c/${slug}/dashboard`);
  const tz = clinicTimeZone(clinic);

  const supabase = await createClient();
  const { data: invoice } = await supabase
    .from("invoices")
    .select("id, number, status, currency, notes, created_at, issued_at, patient:patients(id, full_name, phone)")
    .eq("id", id).eq("clinic_id", clinic.id).maybeSingle();
  if (!invoice) notFound();
  const patient = invoice.patient as unknown as { id: string; full_name: string; phone: string | null } | null;
  const [{ data: items }, { data: payments }] = await Promise.all([
    supabase.from("invoice_items").select("id, description, quantity, unit_price").eq("invoice_id", id),
    supabase.from("payments").select("id, amount, method, reference, paid_at").eq("invoice_id", id).order("paid_at"),
  ]);
  const total = (items ?? []).reduce((s, i) => s + i.quantity * Number(i.unit_price), 0);
  const paid = (payments ?? []).reduce((s, p) => s + Number(p.amount), 0);
  const balance = Math.round((total - paid) * 100) / 100;
  const money = (n: number | string) => formatMoney(n, invoice.currency);
  const draft = invoice.status === "draft";

  return (
    <div className="mx-auto max-w-2xl space-y-6">
      <div className="flex justify-between print:hidden">
        <Link href={staff ? `/c/${slug}/billing` : `/c/${slug}/dashboard`} className="text-sm underline">Back</Link>
        {!draft && <PrintButton label="Print invoice" />}
      </div>
      <div className="print:hidden"><Notice error={sp.error} ok={sp.ok} /></div>

      <article className="space-y-6 rounded-xl border border-slate-200 bg-white p-8 print:border-0 print:p-0">
        <header className="flex items-start justify-between border-b-4 border-brand pb-4">
          <div>
            <h1 className="text-2xl font-semibold">{clinic.name}</h1>
            <p className="text-sm text-slate-600">{draft ? "Draft invoice" : `Invoice #${invoice.number}`}</p>
          </div>
          <div className="text-right text-sm">
            <InvoiceState status={invoice.status} total={total} paid={paid} />
            <p className="text-slate-500">{formatDateTime(invoice.issued_at ?? invoice.created_at, tz)}</p>
          </div>
        </header>
        <p className="text-sm">
          <span className="text-slate-500">Bill to:</span>{" "}
          {staff ? <Link className="font-medium underline print:no-underline" href={`/c/${slug}/patients/${patient?.id}`}>{patient?.full_name}</Link> : <b>{patient?.full_name}</b>}
          {patient?.phone && ` · ${patient.phone}`}
        </p>

        <table className="w-full text-sm">
          <thead className="border-b border-slate-200 text-left text-slate-500">
            <tr><th className="py-2">Item</th><th className="py-2 text-right">Qty</th><th className="py-2 text-right">Price</th><th className="py-2 text-right">Amount</th>{draft && staff && <th className="print:hidden" />}</tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {(items ?? []).map((i) => (
              <tr key={i.id}>
                <td className="py-2">{i.description}</td>
                <td className="py-2 text-right">{i.quantity}</td>
                <td className="py-2 text-right">{money(i.unit_price)}</td>
                <td className="py-2 text-right">{money(i.quantity * Number(i.unit_price))}</td>
                {draft && staff && (
                  <td className="py-2 pl-2 text-right print:hidden">
                    <form action={removeItem.bind(null, slug, id)}>
                      <input type="hidden" name="item" value={i.id} />
                      <button className="text-xs text-red-700 underline">Remove</button>
                    </form>
                  </td>
                )}
              </tr>
            ))}
          </tbody>
          <tfoot className="border-t border-slate-200 font-medium">
            <tr><td colSpan={3} className="py-2 text-right">Total</td><td className="py-2 text-right">{money(total)}</td></tr>
            {!draft && <tr><td colSpan={3} className="py-1 text-right text-slate-600">Paid</td><td className="py-1 text-right text-slate-600">{money(paid)}</td></tr>}
            {!draft && <tr><td colSpan={3} className="py-1 text-right">Still to pay</td><td className="py-1 text-right">{money(balance)}</td></tr>}
          </tfoot>
        </table>

        {invoice.notes && <p className="text-sm text-slate-600">{invoice.notes}</p>}

        {!!payments?.length && (
          <div className="text-sm">
            <p className="mb-1 font-medium">Payments</p>
            <ul className="space-y-1 text-slate-600">
              {payments.map((p) => (
                <li key={p.id}>{formatDateTime(p.paid_at, tz)} · {money(p.amount)} · {METHODS[p.method as keyof typeof METHODS] ?? p.method}{p.reference && ` · ${p.reference}`}</li>
              ))}
            </ul>
          </div>
        )}
      </article>

      {staff && draft && (
        <div className="space-y-4 print:hidden">
          <Card title="Add a line">
            <form action={addItem.bind(null, slug, id)} className="flex flex-wrap gap-2">
              <input name="description" required placeholder="Description" className={`${inputClass} flex-1`} />
              <input name="quantity" type="number" min={1} defaultValue={1} aria-label="Quantity" className={`${inputClass} !w-20`} />
              <input name="unit_price" required inputMode="decimal" placeholder="Price" className={`${inputClass} !w-28`} />
              <Button variant="secondary">Add</Button>
            </form>
          </Card>
          <div className="flex gap-3">
            <form action={setInvoiceStatus.bind(null, slug, id, "issued")}><Button>Issue invoice</Button></form>
            <form action={setInvoiceStatus.bind(null, slug, id, "void")}><Button variant="danger">Discard draft</Button></form>
          </div>
          <p className="text-xs text-slate-500">Once issued, an invoice gets its number and can&apos;t be changed.</p>
        </div>
      )}

      {staff && invoice.status === "issued" && (
        <div className="space-y-4 print:hidden">
          {balance > 0 && (
            <Card title="Record a payment">
              <form action={recordPayment.bind(null, slug, id)} className="grid gap-3 sm:grid-cols-[8rem_1fr_1fr_auto] sm:items-end">
                <Field label="Amount"><input name="amount" required inputMode="decimal" defaultValue={balance} className={inputClass} /></Field>
                <Field label="Method">
                  <select name="method" className={inputClass}>
                    {Object.entries(METHODS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
                  </select>
                </Field>
                <Field label="Reference (optional)"><input name="reference" placeholder="Receipt or transfer number" className={inputClass} /></Field>
                <Button>Save</Button>
              </form>
            </Card>
          )}
          {paid === 0 && (
            <form action={setInvoiceStatus.bind(null, slug, id, "void")}>
              <Button variant="danger">Void this invoice</Button>
              <span className="ml-3 text-xs text-slate-500">Use this if it was issued by mistake, then create a new one.</span>
            </form>
          )}
        </div>
      )}
    </div>
  );
}
