"use client";

export function PrintButton({ label = "Print" }: { label?: string }) {
  return (
    <button onClick={() => window.print()} className="rounded-md border border-slate-300 bg-white px-3 py-2 text-sm print:hidden">
      {label}
    </button>
  );
}
