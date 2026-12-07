import type { Metadata } from "next";
import { Geist_Mono, Literata, Source_Sans_3 } from "next/font/google";
import { Toaster } from "sonner";
import "./globals.css";

const uiSans = Source_Sans_3({
  variable: "--font-ui",
  subsets: ["latin", "latin-ext"],
});

const bookSerif = Literata({
  variable: "--font-book",
  subsets: ["latin", "latin-ext"],
});

const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
});

export const metadata: Metadata = {
  title: "Dalimil.AI — Obecní kronika s AI",
  description:
    "Webová aplikace pro psaní obecních kronik s pomocí umělé inteligence",
};

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html lang="cs">
      <body
        className={`${uiSans.variable} ${bookSerif.variable} ${geistMono.variable} font-sans antialiased`}
      >
        {children}
        <Toaster richColors position="top-right" />
      </body>
    </html>
  );
}
