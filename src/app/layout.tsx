import type { Metadata, Viewport } from "next";
import { headers } from "next/headers";
import { Spectral, Amiri, Amiri_Quran, Gaegu } from "next/font/google";
import "./globals.css";
import { UISFXProvider } from "@/components/uisfx-provider";
import NativeShellEnhancements from "@/components/native-shell-enhancements";
import CrashGuard from "@/components/crash-guard";
import { SITE_URL } from "@/lib/site-config";
import { getSiteSkin } from "@/lib/app-settings";

const spectral = Spectral({
  variable: "--font-spectral",
  subsets: ["latin"],
  weight: ["400", "500", "600", "700"],
  style: ["normal", "italic"],
});

const amiri = Amiri({
  variable: "--font-amiri",
  subsets: ["arabic", "latin"],
  weight: ["400", "700"],
});

const amiriQuran = Amiri_Quran({
  variable: "--font-amiri-quran",
  subsets: ["arabic"],
  weight: "400",
  preload: false,
});

const gaegu = Gaegu({
  variable: "--font-gaegu",
  subsets: ["latin"],
  weight: ["400", "700"],
  preload: false,
});

export const metadata: Metadata = {
  metadataBase: new URL(SITE_URL),
  title: {
    default: "Waqt — Prayer-centered life tracker",
    template: "%s · Waqt",
  },
  description:
    "Waqt is a free prayer-centered life tracker: a calendar where the five daily prayers are the fixed anchor, with prayer check-ins, qadaa tracking, prayer friends, masjid iqamah times, dhikr, and full offline support.",
  keywords: [
    "prayer times app", "salah tracker", "prayer accountability",
    "qadaa tracker", "muslim calendar app", "iqamah times",
    "prayer reminder app", "dhikr counter", "hijri calendar",
    "qibla compass", "offline prayer app", "islamic productivity",
  ],
  category: "lifestyle",
  creator: "Waqt",
  manifest: "/manifest.webmanifest",
  applicationName: "Waqt",
  appleWebApp: {
    capable: true,
    // "black-translucent" is the only way to get true fullscreen on iOS.
    // The status bar overlays the app content, so we MUST use
    // env(safe-area-inset-top) padding on fixed/sticky headers.
    statusBarStyle: "black-translucent",
    title: "Waqt",
  },
  // Prevent iOS from auto-linking phone numbers, dates, emails, and addresses,
  // which modifies the DOM and causes hydration mismatches.
  formatDetection: {
    telephone: false,
    date: false,
    email: false,
    address: false,
  },
  icons: {
    icon: [
      { url: "/favicon-32.png", sizes: "32x32", type: "image/png" },
      { url: "/favicon-16.png", sizes: "16x16", type: "image/png" },
      { url: "/icon.svg", type: "image/svg+xml" },
    ],
    apple: [
      { url: "/apple-touch-icon.png", sizes: "180x180", type: "image/png" },
      { url: "/apple-touch-icon-167.png", sizes: "167x167", type: "image/png" },
      { url: "/apple-touch-icon-152.png", sizes: "152x152", type: "image/png" },
    ],
  },
  openGraph: {
    title: "Waqt — Prayer-centered life tracker",
    description:
      "A calendar where the five daily prayers are the fixed anchor — prayer check-ins, qadaa tracking, prayer friends, masjid iqamah times, and full offline support. Free.",
    type: "website",
    url: "/",
    siteName: "Waqt",
    locale: "en_US",
  },
  twitter: {
    card: "summary_large_image",
    title: "Waqt — Prayer-centered life tracker",
    description:
      "A calendar where the five daily prayers are the fixed anchor — check-ins, qadaa tracking, prayer friends, masjid iqamah times. Free.",
  },
  robots: {
    index: true,
    follow: true,
  },
};

export const viewport: Viewport = {
  // Media-aware theme-color: iOS standalone + Android chrome tint should match
  // the app's actual surface, not always-dark. Matches --color-paper (light)
  // and the dark theme's paper token.
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: "#f5f0e8" },
    { media: "(prefers-color-scheme: dark)", color: "#1a1815" },
  ],
  width: "device-width",
  initialScale: 1,
  // NOTE: maximumScale/userScalable are NOT set here — they violate WCAG 1.4.4
  // on web (users must be able to zoom). NativeShellEnhancements applies them
  // only inside the Capacitor shell via the viewport meta tag override.
  viewportFit: "cover",
  // Android Chrome: resize the layout viewport when the on-screen keyboard
  // opens so fixed bottom bars don't cover the focused input.
  interactiveWidget: "resizes-content",
};

export default async function RootLayout({ children }: { children: React.ReactNode }) {
  // Inline script — runs before paint to prevent flash of wrong theme.
  // The nonce comes from middleware (x-nonce) and is also present in the
  // response CSP; Next.js applies the same nonce to its own boot scripts.
  const nonce = (await headers()).get("x-nonce") ?? undefined;
  // Admin-chosen visitor default (app_settings.site_skin, cached 30s) —
  // a user's own waqt:skin preference still wins.
  const siteSkin = await getSiteSkin();
  const themeScript = `(function(){try{var g=function(k){try{return localStorage.getItem(k)}catch(e){return null}},t=g("waqt:theme"),r=document.documentElement,d=${process.env.NODE_ENV === "development"};r.setAttribute("data-theme",t==="dark"||(t==="system"&&matchMedia("(prefers-color-scheme: dark)").matches)?"dark":"light");var s=g("waqt:skin"),p=g("waqt:plat"),plat=/iPhone|iPad|iPod/.test(navigator.userAgent)?"ios":/Android/.test(navigator.userAgent)?"android":"none",q;if(p==="ios"||p==="android")plat=p;if(d){q=new URLSearchParams(location.search);var qs=q.get("skin");if(qs==="classic"||qs==="sketchbook")s=qs;var qp=q.get("plat");if(qp==="none"||qp==="ios"||qp==="android")plat=qp}var b=function(k,v){var x=g(k);return x==="1"||x==="true"?true:x==="0"||x==="false"?false:v};var sk=s==="classic"||s==="sketchbook"?s:"${siteSkin}";r.setAttribute("data-skin",sk);if(sk==="sketchbook"&&!document.getElementById("sketchbook-css")){var l=document.createElement("link");l.id="sketchbook-css";l.rel="stylesheet";l.href="/sketchbook.css?v=144";document.head.appendChild(l)}r.setAttribute("data-plat",plat);r.setAttribute("data-drawn",b("waqt:drawn",true)?"on":"off");r.setAttribute("data-font",g("waqt:font")==="serif"?"serif":"hand");r.setAttribute("data-size",g("waqt:size")==="regular"?"regular":"compact");r.setAttribute("data-colour",g("waqt:colour")==="ink"?"ink":"soft");r.setAttribute("data-calm",b("waqt:calm",false)?"on":"off")}catch(e){}})()`;

  return (
    <html
      lang="en"
      className={`${spectral.variable} ${amiri.variable} ${amiriQuran.variable} ${gaegu.variable} h-full antialiased`}
      suppressHydrationWarning
    >
      <head>
        <script nonce={nonce} dangerouslySetInnerHTML={{ __html: themeScript }} />
      </head>
      <body className="min-h-dvh flex flex-col" style={{ fontFamily: "var(--font-spectral), Georgia, serif" }}>
        <NativeShellEnhancements />
        <CrashGuard />
        <UISFXProvider>{children}</UISFXProvider>
      </body>
    </html>
  );
}
