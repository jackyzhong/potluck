import type { Metadata, Viewport } from "next";
import { Plus_Jakarta_Sans } from "next/font/google";
import { SendWaiting } from "@/src/components/offline/SendWaiting";
import { ServiceWorker } from "@/src/components/offline/ServiceWorker";
import { themeInitScript } from "@/src/lib/theme";
import "./globals.css";

const plusJakartaSans = Plus_Jakarta_Sans({
  variable: "--font-plus-jakarta",
  subsets: ["latin"],
  display: "swap",
});

export const metadata: Metadata = {
  title: "Potluck | Split the bill. Zero friction.",
  description: "The account-less, ad-free way to track group expenses.",
  appleWebApp: { capable: true, title: "Potluck", statusBarStyle: "default" },
};

// The colour around the page, where the browser or phone draws it: --bg.
export const viewport: Viewport = {
  // Draw to the edges of the screen, so the bars at the bottom can sit against the
  // home indicator. Everything else keeps clear of it with env(safe-area-inset-*).
  viewportFit: "cover",
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: "#F7F7FA" },
    { media: "(prefers-color-scheme: dark)", color: "#0F0F1A" },
  ],
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    // suppressHydrationWarning: the inline script below may set data-theme on
    // <html> before React hydrates.
    <html
      lang="en"
      className={`${plusJakartaSans.variable} h-full antialiased`}
      suppressHydrationWarning
    >
      <head>
        <script dangerouslySetInnerHTML={{ __html: themeInitScript }} />
      </head>
      <body className="min-h-full flex flex-col">
        {children}
        <ServiceWorker />
        <SendWaiting />
      </body>
    </html>
  );
}
