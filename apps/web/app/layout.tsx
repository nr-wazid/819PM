import type { Metadata, Viewport } from "next";
import { IBM_Plex_Mono, Instrument_Sans } from "next/font/google";
import Script from "next/script";
import type { ReactNode } from "react";
import { AppShellRouter } from "@/ui/root-shell";
import { THEME_INIT_SCRIPT } from "@/ui/theme";
import "./globals.css";

const operationalSans = Instrument_Sans({
  subsets: ["latin"],
  variable: "--font-operational-sans",
  display: "swap",
});

const operationalMono = IBM_Plex_Mono({
  subsets: ["latin"],
  weight: ["400", "500", "600"],
  variable: "--font-operational-mono",
  display: "swap",
});

export const metadata: Metadata = {
  title: {
    default: "Service Business Platform",
    template: "%s · Service Business Platform",
  },
  description:
    "Operational workspace for managing a service business, its website and customer records.",
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  colorScheme: "light dark",
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html
      lang="en"
      suppressHydrationWarning
      className={`${operationalSans.variable} ${operationalMono.variable}`}
    >
      <head>
        <Script id="sbp-theme-init" strategy="beforeInteractive">
          {THEME_INIT_SCRIPT}
        </Script>
      </head>
      <body>
        <AppShellRouter>{children}</AppShellRouter>
      </body>
    </html>
  );
}
