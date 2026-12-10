import type { Metadata } from "next";
import { connection } from "next/server";
import "./globals.css";

export const metadata: Metadata = {
  title: {
    default: "Shiftbook · Staff timesheets",
    template: "%s · Shiftbook",
  },
  description: "The timesheet workspace for Australian hospitality teams.",
  icons: { icon: "/shiftbook.svg" },
};

export default async function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  // Next adds the proxy's per-request CSP nonce to its hydration scripts.
  await connection();
  return (
    <html lang="en-AU">
      <body>{children}</body>
    </html>
  );
}
