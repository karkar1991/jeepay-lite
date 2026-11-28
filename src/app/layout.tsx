import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "Jeepay Lite — payment operations",
  description:
    "Merchant dashboard, hosted checkout and manual payment reconciliation for KBZPay, Wave and AYA collections.",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
