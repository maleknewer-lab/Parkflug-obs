import type { Metadata, Viewport } from "next";
import { NextIntlClientProvider } from "next-intl";
import { getLocale, getMessages } from "next-intl/server";
import { Geist, Geist_Mono } from "next/font/google";
import "@/styles/tokens.css";
import "@/styles/app.css";
import "@/styles/overrides.css";

// next/font self-hosts the fonts at build time (no request to Google from the visitor's browser → DSGVO).
const geist = Geist({ subsets: ["latin"], variable: "--font-geist", display: "swap" });
const geistMono = Geist_Mono({ subsets: ["latin"], variable: "--font-geist-mono", display: "swap" });

export const metadata: Metadata = { title: "Park Operations", robots: { index: false, follow: false } };
export const viewport: Viewport = { width: "device-width", initialScale: 1 };

// Same as js/theme.js: apply the saved theme before first paint. Staff screens start dark like the demo
// (Fawaz 2026-12-02); customer pages follow the device setting until the visitor picks one.
const THEME_SCRIPT = `(function(){try{var t=localStorage.getItem("theme");if(!t&&!/^\\/(book|manage|unsubscribe)(\\/|$)/.test(location.pathname))t="dark";if(t)document.documentElement.dataset.theme=t}catch(e){}})();`;

export default async function RootLayout({ children }: { children: React.ReactNode }) {
  const [locale, messages] = await Promise.all([getLocale(), getMessages()]);
  return (
    <html lang={locale} className={`${geist.variable} ${geistMono.variable}`} suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: THEME_SCRIPT }} />
      </head>
      <body>
        <NextIntlClientProvider locale={locale} messages={messages}>{children}</NextIntlClientProvider>
      </body>
    </html>
  );
}
