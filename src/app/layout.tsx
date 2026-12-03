import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "Clinic",
  description: "Appointments and records for clinics, their teams and their patients.",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    // suppressHydrationWarning: browser extensions (e.g. Scribe, Grammarly) add attributes to <html>,
    // which would otherwise show a harmless "hydration" warning in development.
    <html lang="en" className="h-full antialiased" suppressHydrationWarning>
      <body className="min-h-full flex flex-col">{children}</body>
    </html>
  );
}
