import type { ComponentProps, ReactNode } from "react";

export const inputClass =
  "w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-sm outline-none focus:border-brand focus:ring-2 focus:ring-brand/20";

export function Button({ className = "", variant = "primary", ...props }: ComponentProps<"button"> & { variant?: "primary" | "secondary" | "danger" }) {
  const styles = {
    primary: "bg-brand text-white hover:opacity-90",
    secondary: "border border-slate-300 bg-white text-slate-800 hover:bg-slate-50",
    danger: "border border-red-200 bg-white text-red-700 hover:bg-red-50",
  }[variant];
  return <button className={`rounded-md px-4 py-2 text-sm font-medium disabled:opacity-50 ${styles} ${className}`} {...props} />;
}

export function Card({ title, children, action }: { title?: ReactNode; children: ReactNode; action?: ReactNode }) {
  return (
    <section className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
      {(title || action) && (
        <div className="mb-4 flex items-center justify-between gap-4">
          {title && <h2 className="text-lg font-semibold">{title}</h2>}
          {action}
        </div>
      )}
      {children}
    </section>
  );
}

export function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <label className="block space-y-1">
      <span className="block text-sm font-medium text-slate-700">{label}</span>
      {children}
    </label>
  );
}

/** Shows ?error=... or ?ok=... messages that actions send back in the URL. */
export function Notice({ error, ok }: { error?: string | string[]; ok?: string | string[] }) {
  const e = Array.isArray(error) ? error[0] : error;
  const o = Array.isArray(ok) ? ok[0] : ok;
  if (e) return <p role="alert" className="rounded-md border border-red-200 bg-red-50 px-4 py-2 text-sm text-red-800">{e}</p>;
  if (o) return <p role="status" className="rounded-md border border-emerald-200 bg-emerald-50 px-4 py-2 text-sm text-emerald-800">{o}</p>;
  return null;
}

const STATUS_STYLES: Record<string, string> = {
  booked: "bg-sky-50 text-sky-800",
  confirmed: "bg-indigo-50 text-indigo-800",
  checked_in: "bg-amber-50 text-amber-800",
  completed: "bg-emerald-50 text-emerald-800",
  cancelled: "bg-slate-100 text-slate-500 line-through",
  no_show: "bg-red-50 text-red-700",
};

export function StatusBadge({ status }: { status: string }) {
  return (
    <span className={`rounded-full px-2 py-0.5 text-xs font-medium ${STATUS_STYLES[status] ?? "bg-slate-100"}`}>
      {status.replace("_", " ")}
    </span>
  );
}

export function InvoiceState({ status, total, paid }: { status: string; total: number; paid: number }) {
  const label = status === "draft" ? "draft" : status === "void" ? "void" : Number(paid) >= Number(total) ? "paid" : Number(paid) > 0 ? "part paid" : "unpaid";
  const color = { draft: "text-slate-500", void: "text-slate-400 line-through", paid: "text-emerald-700", "part paid": "text-amber-700", unpaid: "text-red-700" }[label];
  return <span className={`font-medium ${color}`}>{label}</span>;
}
