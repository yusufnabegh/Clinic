import Link from "next/link";
import { redirect } from "next/navigation";
import { getClinic, getRole } from "@/lib/clinic";
import { createClient } from "@/lib/supabase/server";
import { Button, Card, Notice, inputClass } from "@/components/ui";

// Staff: find a patient.
export default async function PatientsPage({ params, searchParams }: PageProps<"/c/[slug]/patients">) {
  const { slug } = await params;
  const sp = await searchParams;
  const clinic = await getClinic(slug);
  const role = await getRole(clinic.id);
  if (!role || role === "patient") redirect(`/c/${slug}/dashboard`);

  const q = typeof sp.q === "string" ? sp.q.trim() : "";
  const supabase = await createClient();
  let query = supabase.from("patients").select("id, full_name, phone, date_of_birth").eq("clinic_id", clinic.id).order("full_name").limit(100);
  if (q) {
    // Escape characters that have a meaning in the search filter.
    const safe = q.replace(/[%,()*\\]/g, " ");
    query = query.or(`full_name.ilike.%${safe}%,phone.ilike.%${safe}%`);
  }
  const { data: patients } = await query;

  return (
    <div className="mx-auto max-w-3xl space-y-6">
      <div className="flex items-center justify-between">
        <h1 className="text-2xl font-semibold">Patients</h1>
        <Link href={`/c/${slug}/dashboard`} className="text-sm underline">Back</Link>
      </div>
      <Notice ok={sp.ok} />
      <form className="flex gap-3">
        <input name="q" defaultValue={q} placeholder="Search by name or phone" className={inputClass} />
        <Button variant="secondary">Search</Button>
      </form>
      <Card>
        <ul className="divide-y divide-slate-100">
          {(patients ?? []).map((p) => (
            <li key={p.id}>
              <Link href={`/c/${slug}/patients/${p.id}`} className="flex justify-between gap-3 py-3 hover:bg-slate-50">
                <span className="font-medium">{p.full_name}</span>
                <span className="text-sm text-slate-500">{p.phone ?? ""}</span>
              </Link>
            </li>
          ))}
          {!patients?.length && <li className="py-3 text-sm text-slate-500">No patients found.</li>}
        </ul>
      </Card>
    </div>
  );
}
