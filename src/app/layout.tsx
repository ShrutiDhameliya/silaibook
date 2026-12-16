import type { Metadata, Viewport } from "next";
import { Fraunces, Noto_Sans, Noto_Sans_Devanagari, Noto_Sans_Gujarati } from "next/font/google";
import { cn } from "@/lib/utils";
import "./globals.css";

const fraunces = Fraunces({ variable: "--font-fraunces", subsets: ["latin"], display: "swap" });
const notoSans = Noto_Sans({ variable: "--font-noto-sans", subsets: ["latin"], display: "swap" });
const notoDevanagari = Noto_Sans_Devanagari({ variable: "--font-noto-devanagari", subsets: ["devanagari"], display: "swap" });
const notoGujarati = Noto_Sans_Gujarati({ variable: "--font-noto-gujarati", subsets: ["gujarati"], display: "swap" });

export const metadata: Metadata = {
  title: { default: "SilaiBook", template: "%s · SilaiBook" },
  description: "Order, design confirmation and booking for tailors and boutiques.",
};

export const viewport: Viewport = {
  themeColor: "#7A1F45",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html
      lang="en"
      className={cn(
        "h-full antialiased",
        fraunces.variable,
        notoSans.variable,
        notoDevanagari.variable,
        notoGujarati.variable,
      )}
    >
      <body className="min-h-full flex flex-col">{children}</body>
    </html>
  );
}