import type { Metadata } from "next";
import "@/design-system/tokens.css";
import "./globals.css";

export const metadata: Metadata = {
  title: "Twiggy",
  description: "Discover and order food with Genie, Twiggy's personal assistant.",
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
