import type { Metadata, Viewport } from "next";
import { Cormorant_Garamond, Manrope } from "next/font/google";
import "./globals.css";

// Elegant serif for headings, clean sans for body — loaded with next/font
// and exposed to Tailwind via the --font-serif / --font-sans variables.
const serif = Cormorant_Garamond({
  subsets: ["latin"],
  weight: ["400", "500", "600", "700"],
  variable: "--font-serif",
  display: "swap",
});

const sans = Manrope({
  subsets: ["latin"],
  weight: ["300", "400", "500", "600", "700"],
  variable: "--font-sans",
  display: "swap",
});

/**
 * STEP 4A-2 — absolute og:image / twitter:image URLs.
 * NEXT_PUBLIC_SITE_URL is the authority; on Vercel it falls back to the
 * deployment's own URL (set automatically at build time), so the live
 * site never publishes localhost links. `||` (not `??`) so an EMPTY
 * variable behaves as unset instead of crashing `new URL("")`.
 */
const siteUrl =
  process.env.NEXT_PUBLIC_SITE_URL ||
  (process.env.VERCEL_URL ? `https://${process.env.VERCEL_URL}` : "") ||
  "http://localhost:3000";

export const metadata: Metadata = {
  metadataBase: new URL(siteUrl),
  title: {
    default: "Lake Flavour — Crisp. Golden. Straight from the lake.",
    template: "%s — Lake Flavour",
  },
  description:
    "Fried omena from Lake Victoria, Kenya — washed to remove stones and shell, fried in fresh vegetable oil, prepared to your taste. Order online, delivered within Nairobi. Pay on delivery with cash or M-Pesa.",
  openGraph: {
    title: "Lake Flavour — Fried Omena, delivered in Nairobi",
    description:
      "Fried omena from Lake Victoria, washed to remove stones and shell, fried in fresh vegetable oil. Order online — delivered within Nairobi, pay on delivery.",
    images: ["/og-image.jpg"],
    type: "website",
    siteName: "Lake Flavour",
  },
  twitter: {
    card: "summary_large_image",
  },
};

export const viewport: Viewport = {
  themeColor: "#0A0A0A",
};

export default function RootLayout({
  children,
}: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="en" className={`${serif.variable} ${sans.variable}`}>
      <body className="bg-background font-sans text-cream antialiased">
        {children}
      </body>
    </html>
  );
}
