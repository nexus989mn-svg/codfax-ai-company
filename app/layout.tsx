import type { Metadata, Viewport } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "Codfax AI Company",
  description: "Central de operações inteligentes da Codfax.",
  applicationName: "Codfax",
  manifest: "/manifest.webmanifest",
  icons: { icon: "/brand-mark.svg", apple: "/brand-mark.svg" }
};

export const viewport: Viewport = {
  themeColor: "#101fc5",
  width: "device-width",
  initialScale: 1
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return <html lang="pt-BR"><body>{children}</body></html>;
}