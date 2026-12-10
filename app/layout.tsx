import type { Metadata, Viewport } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "CODFAX AI Company | JARVIS Command Center",
  description: "Escritório virtual e central de comando da CODFAX AI Company.",
  applicationName: "CODFAX",
  manifest: "/manifest.webmanifest",
  icons: { icon: "/brand-mark.svg", apple: "/brand-mark.svg" }
};

export const viewport: Viewport = {
  themeColor: "#090c0d",
  width: "device-width",
  initialScale: 1
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return <html lang="pt-BR"><body>{children}</body></html>;
}
