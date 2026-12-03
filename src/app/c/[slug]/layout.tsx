import Link from "next/link";
import type { CSSProperties } from "react";
import { brandColor, getClinic, getRole, getUser, ROLE_LABELS } from "@/lib/clinic";
import { signOut } from "@/app/auth-actions";

// Every page under /c/<clinic> gets that clinic's name and colour.
export default async function ClinicLayout({ children, params }: LayoutProps<"/c/[slug]">) {
  const { slug } = await params;
  const clinic = await getClinic(slug);
  const [user, role] = await Promise.all([getUser(), getRole(clinic.id)]);

  return (
    <div className="flex flex-1 flex-col" style={{ "--brand": brandColor(clinic) } as CSSProperties}>
      <header className="bg-brand text-white">
        <div className="mx-auto flex max-w-5xl items-center justify-between gap-4 px-4 py-4">
          <Link href={`/c/${slug}`} className="flex items-center gap-3 text-lg font-semibold">
            {clinic.branding?.logo_url?.startsWith("https://") && (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={clinic.branding.logo_url} alt="" className="h-8 w-8 rounded bg-white object-contain" />
            )}
            {clinic.name}
          </Link>
          {user && (
            <div className="flex items-center gap-3 text-sm">
              <span className="hidden opacity-90 sm:inline">
                {user.email}
                {role && ` · ${ROLE_LABELS[role]}`}
              </span>
              <form action={signOut}>
                <button className="rounded-md border border-white/40 px-3 py-1 hover:bg-white/10">Sign out</button>
              </form>
            </div>
          )}
        </div>
      </header>
      <div className="mx-auto w-full max-w-5xl flex-1 px-4 py-8">{children}</div>
    </div>
  );
}
