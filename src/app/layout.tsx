import type { Metadata } from "next";
import { Inter, DM_Serif_Display } from "next/font/google";
import { CookieBanner } from "@/components/CookieBanner";
import "./globals.css";

const inter = Inter({
  variable: "--font-inter",
  subsets: ["latin"],
  display: "swap",
});

const dmSerif = DM_Serif_Display({
  variable: "--font-dm-serif",
  subsets: ["latin"],
  weight: "400",
  display: "swap",
});

export const metadata: Metadata = {
  title: {
    default: "Accqui TalentOS — Join the movement",
    template: "%s · Accqui TalentOS",
  },
  description:
    "Apply, contribute, beta-test, or join the community. The internal operating system for everyone building Accqui with us.",
  metadataBase: new URL("https://join.accqui.com"),
  openGraph: {
    title: "Accqui TalentOS — Join the movement",
    description: "Apply, contribute, beta-test, or join the community.",
    type: "website",
    locale: "en_GB",
  },
};

export default function RootLayout({
  children,
}: Readonly<{ children: React.ReactNode }>) {
  return (
    <html
      lang="en"
      className={`${inter.variable} ${dmSerif.variable} h-full antialiased`}
      data-brand="mission"
    >
      <body className="min-h-full flex flex-col">
        {children}
        <CookieBanner />
      </body>
    </html>
  );
}
