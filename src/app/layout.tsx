import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "Clinic",
  description: "Appointments and records for clinics, their teams and their patients.",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="en" className="h-full antialiased">
      <body className="min-h-full flex flex-col">{children}</body>
    </html>
  );
}
