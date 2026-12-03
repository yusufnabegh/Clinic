import Link from "next/link";
import { redirect } from "next/navigation";
import { BILLING, PRICE_LIST, clinicCurrency, clinicTimeZone, formatMoney, getClinic, getRole } from "@/lib/clinic";
import { createClient } from "@/lib/supabase/server";
import { dayRange, formatDateTime, todayIn } from "@/lib/time";
import { Button, Card, InvoiceState, Notice, inputClass } from "@/components/ui";
import { addService, updateService } from "./actions";

const FILTERS = { all: "All", unpaid: "Unpaid", draft: "Drafts" } as const;

// Billing home: this month's numbers, the invoice list and the price list.
export default async function BillingPage({ params, searchParams }: PageProps<"/c/[slug]/billing">) {
  const { slug } = await params;
  const sp = await searchParams;
  const clinic = await getClinic(slug);
  const role = await getRole(clinic.id);
  if (!role || !BILLING.includes(role)) redirect(`/c/${slug}/dashboard`);
  const tz = clinicTimeZone(clinic);
  const currency = clinicCurrency(clinic);
  const filter = (typeof sp.show === "string" && sp.show in FILTERS ? sp.show : "all") as keyof typeof FILTERS;

  const supabase = await createClient();
  const [{ data: invoices }, { data: totals }, { data: services }] = await Promise.all([
    supabase.from("invoices").select("id, number, status, created_at, issued_at, patient:patients(id, full_name)").eq("clinic_id", clinic.id).order("created_at", { ascending: false }).limit(200),
    supabase.from("invoice_totals").select("invoice_id, total, paid").eq("clinic_id", clinic.id),
    supabase.from("services").select("id, name, price, active").eq("clinic_id", clinic.id).order("name"),
  ]);
  const totalOf = new Map((totals ?? []).map((t) => [t.invoice_id, { total: Number(t.total), paid: Number(t.paid) }]));
  const rows = ((invoices ?? []) as unknown as { id: string; number: number | null; status: string; created_at: string; issued_at: string | null; patient: { id: string; full_name: string } | null }[])
    .map((i) => ({ ...i, ...(totalOf.get(i.id) ?? { total: 0, paid: 0 }) }));

  // This month, in the clinic's time zone.
  const monthStart = dayRange(todayIn(tz).slice(0, 8) + "01", tz).start;
  const issued = rows.filter((r) => r.status === "issued");
  const thisMonth = issued.filter((r) => (r.issued_at ?? "") >= monthStart);
  const billedThisMonth = thisMonth.reduce((s, r) => s + r.total, 0);
  const outstanding = issued.reduce((s, r) => s + (r.total - r.paid), 0);
  const { data: monthPayments } = await supabase.from("payments").select("amount").eq("clinic_id", clinic.id).gte("paid_at", monthStart);
  const collectedThisMonth = (monthPayments ?? []).reduce((s, p) => s + Number(p.amount), 0);

  const shown = rows.filter((r) => filter === "all" || (filter === "draft" ? r.status === "draft" : r.status === "issued" && r.paid < r.total));
  const canEditPrices = PRICE_LIST.includes(role);

  return (
    <div className="mx-auto max-w-4xl space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-2xl font-semibold">Billing</h1>
        <div className="flex gap-2 text-sm">
          <Link href={`/c/${slug}/billing/new`} className="rounded-md bg-brand px-3 py-2 font-medium text-white">New invoice</Link>
          <Link href={`/c/${slug}/dashboard`} className="rounded-md border border-slate-300 bg-white px-3 py-2">Back</Link>
        </div>
      </div>
      <Notice error={sp.error} ok={sp.ok} />

      <div className="grid gap-4 sm:grid-cols-3">
        {[["Billed this month", billedThisMonth], ["Collected this month", collectedThisMonth], ["Still owed (all time)", outstanding]].map(([label, value]) => (
          <div key={label as string} className="rounded-xl border border-slate-200 bg-white p-4">
            <p className="text-sm text-slate-500">{label}</p>
            <p className="text-2xl font-semibold">{formatMoney(value as number, currency)}</p>
          </div>
        ))}
      </div>

      <Card
        title="Invoices"
        action={
          <div className="flex gap-1 text-sm">
            {Object.entries(FILTERS).map(([k, label]) => (
              <Link key={k} href={`/c/${slug}/billing?show=${k}`} className={`rounded-md px-3 py-1 ${k === filter ? "bg-brand text-white" : "border border-slate-300 bg-white"}`}>{label}</Link>
            ))}
          </div>
        }
      >
        <ul className="divide-y divide-slate-100 text-sm">
          {shown.map((i) => (
            <li key={i.id}>
              <Link href={`/c/${slug}/billing/${i.id}`} className="grid grid-cols-[6rem_1fr_auto_auto] items-center gap-3 py-2 hover:bg-slate-50">
                <span className="font-mono">{i.number ? `#${i.number}` : "draft"}</span>
                <span>{i.patient?.full_name}<span className="block text-xs text-slate-500">{formatDateTime(i.issued_at ?? i.created_at, tz)}</span></span>
                <span>{formatMoney(i.total, currency)}</span>
                <InvoiceState status={i.status} total={i.total} paid={i.paid} />
              </Link>
            </li>
          ))}
          {!shown.length && <li className="py-2 text-slate-500">No invoices here.</li>}
        </ul>
      </Card>

      <section id="prices">
        <Card title="Price list">
          <ul className="mb-4 divide-y divide-slate-100 text-sm">
            {(services ?? []).map((s) => (
              <li key={s.id} className="py-2">
                {canEditPrices ? (
                  <form action={updateService.bind(null, slug, s.id)} className="flex flex-wrap items-center gap-3">
                    <span className="flex-1 font-medium">{s.name}</span>
                    <input name="price" defaultValue={s.price} inputMode="decimal" aria-label={`${s.name} price`} className={`${inputClass} !w-28`} />
                    <label className="flex items-center gap-1"><input type="checkbox" name="active" defaultChecked={s.active} /> In use</label>
                    <Button variant="secondary" className="!px-3 !py-1">Save</Button>
                  </form>
                ) : (
                  <div className="flex justify-between"><span>{s.name}{!s.active && " (not in use)"}</span><span>{formatMoney(s.price, currency)}</span></div>
                )}
              </li>
            ))}
            {!services?.length && <li className="py-2 text-slate-500">No prices yet.</li>}
          </ul>
          {canEditPrices && (
            <form action={addService.bind(null, slug)} className="flex flex-wrap gap-3">
              <input name="name" required placeholder="Service, e.g. Consultation" className={`${inputClass} flex-1`} />
              <input name="price" required inputMode="decimal" placeholder={`Price (${currency})`} className={`${inputClass} !w-36`} />
              <Button>Add</Button>
            </form>
          )}
        </Card>
      </section>
    </div>
  );
}
