import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { clinicTimeZone, getClinic, getRole } from "@/lib/clinic";
import { createClient } from "@/lib/supabase/server";
import { formatDateTime } from "@/lib/time";
import { PrintButton } from "@/components/print-button";

// A printable prescription. Clinical staff and the patient themself can open it.
export default async function PrescriptionPage({ params }: PageProps<"/c/[slug]/prescriptions/[id]">) {
  const { slug, id } = await params;
  const clinic = await getClinic(slug);
  const role = await getRole(clinic.id);
  if (!role) redirect(`/c/${slug}`);

  const supabase = await createClient();
  const { data: rx } = await supabase
    .from("prescriptions")
    .select("id, created_at, prescribed_by, medication, dosage, frequency, duration, instructions, patient:patients(id, full_name, date_of_birth)")
    .eq("id", id)
    .eq("clinic_id", clinic.id)
    .maybeSingle();
  if (!rx) notFound();
  const patient = rx.patient as unknown as { id: string; full_name: string; date_of_birth: string | null } | null;
  const { data: doctor } = await supabase.from("doctors").select("display_name, specialty").eq("clinic_id", clinic.id).eq("user_id", rx.prescribed_by).maybeSingle();
  const { data: profile } = doctor ? { data: null } : await supabase.from("profiles").select("full_name").eq("id", rx.prescribed_by).maybeSingle();
  const back = role === "patient" ? `/c/${slug}/dashboard` : `/c/${slug}/patients/${patient?.id}#prescriptions`;

  return (
    <div className="mx-auto max-w-xl space-y-6">
      <div className="flex justify-between print:hidden">
        <Link href={back} className="text-sm underline">Back</Link>
        <PrintButton label="Print prescription" />
      </div>
      <article className="space-y-6 rounded-xl border border-slate-200 bg-white p-8 print:border-0 print:p-0">
        <header className="border-b-4 border-brand pb-4">
          <h1 className="text-2xl font-semibold">{clinic.name}</h1>
          <p className="text-sm text-slate-600">{doctor ? `${doctor.display_name}${doctor.specialty ? ` · ${doctor.specialty}` : ""}` : profile?.full_name}</p>
        </header>
        <div className="flex justify-between text-sm">
          <p><span className="text-slate-500">Patient:</span> <b>{patient?.full_name}</b>{patient?.date_of_birth && ` (born ${patient.date_of_birth})`}</p>
          <p className="text-slate-500">{formatDateTime(rx.created_at, clinicTimeZone(clinic))}</p>
        </div>
        <div className="space-y-1">
          <p className="text-3xl font-serif">℞</p>
          <p className="text-xl font-semibold">{rx.medication} {rx.dosage}</p>
          <p>{[rx.frequency, rx.duration].filter(Boolean).join(" · ")}</p>
          {rx.instructions && <p className="text-slate-700">{rx.instructions}</p>}
        </div>
        <p className="pt-12 text-right text-sm text-slate-500">Signature: ____________________</p>
      </article>
    </div>
  );
}
