/* Hallmark · pre-emit critique: P5 H5 E5 S5 R5 V5
 * Macrostructure: full-bleed hero with Arabic calligraphy background →
 *   principle band → Arabic quote → letter close → footer
 * Spectral for editorial Latin text, Amiri for Arabic.
 * Warm contemplative palette. No gradients. No AI-slop patterns.
 *
 * Animation: CSS-only fade-ins (no motion/react) for instant first paint.
 */
import Link from "next/link";
import type { Metadata } from "next";
import { ArrowRight } from "lucide-react";
import { SITE_URL } from "@/lib/site-config";
import { ShareQrButton } from "@/components/share-qr";

// Static — the proxy (src/proxy.ts) already redirects logged-in users
// from / to /calendar/day, so this page only renders for logged-out visitors.
// Prerendered at build time and served from the CDN edge for instant first load.
export const dynamic = "force-static";

export const metadata: Metadata = {
  alternates: { canonical: "/" },
};

// Structured data for search engines and AI crawlers (Google, Bing,
// ChatGPT/Perplexity retrieval). Kept in sync with the visible page copy.
const jsonLd = {
  "@context": "https://schema.org",
  "@graph": [
    {
      "@type": "WebSite",
      "@id": `${SITE_URL}/#website`,
      url: SITE_URL,
      name: "Waqt",
      description:
        "A prayer-centered life tracker — a calendar where the five daily prayers are the fixed anchor.",
      inLanguage: "en",
    },
    {
      "@type": "WebApplication",
      "@id": `${SITE_URL}/#app`,
      name: "Waqt",
      alternateName: "MyWaqt",
      url: SITE_URL,
      applicationCategory: "LifestyleApplication",
      operatingSystem: "Web, iOS, Android",
      browserRequirements: "Requires JavaScript",
      description:
        "Waqt is a free prayer-centered life tracker. A calendar where the five daily prayers are the fixed anchor everything else is scheduled around — with one-tap prayer check-ins, qadaa tracking, prayer analytics, prayer friends and streaks, masjid iqamah times, homework and goals tracking, a dhikr counter, Hijri calendar, Qibla compass, 99 Names of Allah, a curated talks library, and full offline support.",
      offers: { "@type": "Offer", price: "0", priceCurrency: "USD" },
      featureList: [
        "Prayer-anchored calendar (day, month, list views)",
        "One-tap prayer check-in with masjid attendance",
        "Prayer analytics and consistency streaks",
        "Qadaa (missed prayer) tracker per salah",
        "Prayer friends and group accountability",
        "Masjid finder with iqamah and Jumu'ah times",
        "Recurring events, reminders, homework and goals",
        "Public calendar sharing",
        "Full offline support with background sync",
        "Prayer time notifications",
        "Dhikr counter with curated sequences",
        "Hijri calendar, Qibla compass, 99 Names of Allah",
        "Curated talks library",
      ],
      inLanguage: "en",
    },
    {
      "@type": "FAQPage",
      "@id": `${SITE_URL}/#faq`,
      mainEntity: [
        {
          "@type": "Question",
          name: "What is Waqt?",
          acceptedAnswer: {
            "@type": "Answer",
            text: "Waqt is a prayer-centered life tracker — a calendar where the five daily prayers are fixed anchors and everything else (events, tasks, reminders) is scheduled around them. It combines prayer accountability check-ins with everyday planning.",
          },
        },
        {
          "@type": "Question",
          name: "Is Waqt free?",
          acceptedAnswer: {
            "@type": "Answer",
            text: "Yes. Prayer tracking is free forever — accountability is never gated behind a paywall.",
          },
        },
        {
          "@type": "Question",
          name: "Does Waqt work offline?",
          acceptedAnswer: {
            "@type": "Answer",
            text: "Yes. You can open the app, add events, log prayers, and adjust qadaa without internet. Changes queue locally and sync automatically when you reconnect.",
          },
        },
        {
          "@type": "Question",
          name: "Does Waqt show iqamah times for local masjids?",
          acceptedAnswer: {
            "@type": "Answer",
            text: "Yes. The masjid finder shows nearby masjids with iqamah and Jumu'ah times, sourced from mosque websites, community submissions, and public registries.",
          },
        },
      ],
    },
  ],
};

export default function MarketingPage() {
  return (
    <div className="flex min-h-dvh flex-col" style={{ fontFamily: "var(--font-spectral), Georgia, serif" }}>
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: JSON.stringify(jsonLd) }}
      />
      {/* ── Nav ── */}
      <header
        className="fixed top-0 left-0 right-0 z-50 backdrop-blur-md"
        style={{
          backgroundColor: "color-mix(in oklab, var(--color-paper) 85%, transparent)",
          paddingTop: "env(safe-area-inset-top)",
        }}
      >
        <div className="flex items-center justify-between px-6 py-4 sm:px-10 lg:px-16">
          <div className="flex items-baseline gap-3 select-none">
            <span className="text-lg font-semibold tracking-tight" style={{ color: "var(--color-ink)" }}>
              Waqt
            </span>
            <span className="text-sm" style={{ color: "var(--color-ink-muted)", fontFamily: "var(--font-amiri)" }} dir="rtl">
              وقت
            </span>
          </div>
          <nav className="flex items-center gap-8 text-sm" aria-label="Marketing navigation">
            <Link
              href="/tools"
              className="transition-opacity hover:opacity-60"
              style={{ color: "var(--color-ink-soft)" }}
            >
              Tools
            </Link>
            <Link
              href="/login"
              className="transition-opacity hover:opacity-60"
              style={{ color: "var(--color-ink-soft)" }}
            >
              Log in
            </Link>
            <Link
              href="/signup"
              className="rounded-full px-5 py-2 text-sm font-medium transition-opacity hover:opacity-90"
              style={{ backgroundColor: "var(--color-ink)", color: "var(--color-paper)" }}
            >
              Get started
            </Link>
          </nav>
        </div>
      </header>

      <main>
      {/* ── Hero — a ruled sheet on the desk, doodles in the margins ── */}
      <section
        className="land-rule relative flex min-h-dvh items-center overflow-hidden pt-20"
        style={{
          backgroundColor: "color-mix(in oklab, var(--color-paper) 88%, var(--color-accent-faint))",
        }}
      >
        {/* Arabic background text — "حي على الصلاة" (Come to prayer) as a watermark */}
        <div
          className="absolute inset-0 flex items-center justify-center"
          aria-hidden="true"
          style={{ overflow: "hidden" }}
        >
          <div
            className="select-none whitespace-nowrap text-center"
            style={{
              fontFamily: "var(--font-amiri)",
              fontSize: "clamp(8rem, 22vw, 22rem)",
              color: "var(--color-accent)",
              opacity: 0.12,
              lineHeight: 1,
              transform: "rotate(-5deg)",
            }}
            dir="rtl"
          >
            حي على الصلاة
          </div>
        </div>

        {/* Pen doodles scattered in the margins (sketchbook skin only) */}
        <DoodleCrescent className="land-doodle absolute right-10 top-28 h-16 w-16 rotate-12 sm:right-24 lg:right-40" style={{ "--land-delay": "0.45s", "--doodle-rot": "-18deg" } as React.CSSProperties} />
        <DoodleStar className="land-doodle absolute left-8 top-40 h-8 w-8 -rotate-12 sm:left-20" style={{ "--land-delay": "0.7s", "--doodle-rot": "20deg" } as React.CSSProperties} />
        <DoodleCompass className="land-doodle absolute bottom-28 right-8 h-24 w-24 rotate-6 sm:right-24 lg:right-32" style={{ "--land-delay": "0.9s", "--doodle-rot": "-14deg" } as React.CSSProperties} />
        <DoodleBeads className="land-doodle absolute bottom-32 left-6 h-14 w-24 -rotate-6 sm:left-16" style={{ "--land-delay": "1.05s", "--doodle-rot": "12deg" } as React.CSSProperties} />
        <DoodleUnderline className="land-doodle absolute bottom-16 left-1/2 h-6 w-40 -translate-x-1/2 sm:hidden" style={{ "--land-delay": "0.8s" } as React.CSSProperties} />

        {/* Secondary Arabic — smaller, positioned top-right */}
        <div
          className="absolute right-6 top-32 hidden sm:block lg:right-16"
          aria-hidden="true"
        >
          <span
            style={{
              fontFamily: "var(--font-amiri)",
              fontSize: "clamp(1.5rem, 3vw, 2.5rem)",
              color: "var(--color-warmth)",
              opacity: 0.22,
            }}
            dir="rtl"
          >
            إن الصلاة كانت على المؤمنين كتاباً موقوتاً
          </span>
        </div>

        <div className="relative z-10 w-full px-6 sm:px-10 lg:px-16">
          <div className="max-w-2xl">
            <div className="waqt-fade-up" style={{ animationDelay: "0.05s" }}>
              <p
                className="mb-8 text-xs font-medium uppercase tracking-[0.1em]"
                style={{ color: "var(--color-accent)" }}
              >
                Prayer-centered life tracker
              </p>
            </div>

            <div className="waqt-fade-up" style={{ animationDelay: "0.13s" }}>
              <h1
                className="land-h1 text-5xl font-semibold leading-[1.05] tracking-tight sm:text-6xl lg:text-7xl"
                style={{
                  color: "var(--color-ink)",
                  overflowWrap: "anywhere",
                  minWidth: 0,
                }}
              >
                The five prayers
                <br />
                are the fixed
                <br />
                anchor.
              </h1>
            </div>

            <div className="waqt-fade-up" style={{ animationDelay: "0.25s" }}>
              <p
                className="mt-10 max-w-lg text-lg leading-relaxed"
                style={{ color: "var(--color-ink-soft)" }}
              >
                Everything else fits around them. A calendar that treats
                prayer times as the structure of your day — not a reminder
                you dismiss.
              </p>
            </div>

            {/* Margin note — reads like someone pencilled it in */}
            <div className="waqt-fade-up" style={{ animationDelay: "0.3s" }}>
              <p className="land-margin mt-6 max-w-xs">
                write it down once, keep it every day ↺
              </p>
            </div>

            <div className="waqt-fade-up" style={{ animationDelay: "0.35s" }}>
              <div className="mt-10 flex flex-wrap items-center gap-4">
                <Link
                  href="/signup"
                  className="inline-flex items-center gap-2 rounded-full px-8 py-4 text-base font-medium transition-opacity hover:opacity-90"
                  style={{
                    backgroundColor: "var(--color-ink)",
                    color: "var(--color-paper)",
                  }}
                >
                  Start tracking
                  <ArrowRight className="h-4 w-4" />
                </Link>
                <Link
                  href="/login"
                  className="land-hand text-base font-medium underline underline-offset-4 transition-opacity hover:opacity-60"
                  style={{ color: "var(--color-ink-soft)" }}
                >
                  I have an account
                </Link>
              </div>
            </div>
          </div>
        </div>

      </section>

      {/* ── Features section — what Waqt actually has right now ── */}
      <section
        className="border-y px-6 py-24 sm:px-10 sm:py-32 lg:px-16"
        style={{
          borderColor: "var(--color-paper-3)",
          backgroundColor: "var(--color-paper-2)",
        }}
      >
        <div className="mx-auto max-w-5xl">
          <DoodleArch className="land-doodle float-right ml-6 h-20 w-14 rotate-3 opacity-70" style={{ "--land-delay": "0.3s", "--doodle-rot": "-10deg" } as React.CSSProperties} />
          <div className="waqt-fade-up mb-16 flex items-center gap-4">
            <p
              className="text-xs font-medium uppercase tracking-[0.1em]"
              style={{ color: "var(--color-ink-muted)" }}
            >
              What&apos;s inside
            </p>
            <span
              style={{
                fontFamily: "var(--font-amiri)",
                fontSize: "1.5rem",
                color: "var(--color-accent)",
                opacity: 0.5,
              }}
              dir="rtl"
            >
              الميزات
            </span>
          </div>

          <div className="waqt-fade-up grid gap-x-12 gap-y-16 sm:grid-cols-2 lg:grid-cols-3" style={{ animationDelay: "0.1s" }}>
            <h3
              className="sm:col-span-2 lg:col-span-3 text-xs font-semibold uppercase tracking-[0.1em]"
              style={{ color: "var(--color-ink-muted)" }}
            >
              Prayer & accountability
            </h3>
            <Feature
              title="Prayer-anchored calendar"
              body="Day, month, and list views with the five daily prayers as fixed background bands. Events, tasks, and reminders sit on top. Overlaps stack side-by-side — nothing blocks."
            />
            <Feature
              title="One-tap prayer check-in"
              body="Tap any prayer label to log it. The app asks if you went to the masjid, records the exact time, and shows green completion marks in month view."
            />
            <Feature
              title="Prayer analytics"
              body="See your consistency percentage, average prayer time, and masjid attendance rate for each of the five prayers — all on one dashboard."
            />
            <Feature
              title="Qadaa tracker"
              body="Set how many of each prayer you owe — individually, per salah. Log prayed qadaa one at a time. The tracker counts down per prayer, not as a vague total."
            />
            <Feature
              title="Prayer friends"
              body="Share your six-character prayer code. Send and accept friend requests, see your streaks side-by-side, and hold each other accountable through companionship."
            />
            <Feature
              title="Prayer time notifications"
              body="Get a notification when each prayer window opens, and a reminder 15 minutes before your scheduled events. Asr is automatically adjusted for your calculation method."
            />
            <Feature
              title="Salah Shield"
              body="Optional accountability lock: while a prayer window is open and unmarked, the app holds until you check in. No snoozing your way out — marking it prayed is the only key."
            />
            <h3
              className="sm:col-span-2 lg:col-span-3 text-xs font-semibold uppercase tracking-[0.1em] mt-4"
              style={{ color: "var(--color-ink-muted)" }}
            >
              Your day, planned
            </h3>
            <Feature
              title="Homework & classes"
              body="Track assignments by class with due dates, times, priority, and type. Overdue and due-today items surface on the Today tab so nothing slips past you."
            />
            <Feature
              title="Goals — weekly & long-term"
              body="Set short-term goals for this week and long-term goals with target dates. Check them off with a tap. The Today tab shows what's due and what you've completed."
            />
            <Feature
              title="Recurring events & reminders"
              body="Create events that repeat on selected weekdays. Edit or delete a single occurrence without touching the rest. Custom colors for every event type."
            />
            <Feature
              title="Public calendar sharing"
              body="Generate a shareable link with a named URL. Anyone can see your prayer schedule without an account — useful for family and study groups."
            />
            <Feature
              title="Calendar list view"
              body="See your upcoming events across multiple days in a single scrollable list with dates, time slots, and color tags. Filter what's in progress from what's ended."
            />
            <Feature
              title="Works fully offline"
              body="Open the app, add events, log prayers, adjust qadaa — all without internet. Edits queue locally and sync automatically the moment you reconnect."
            />
            <h3
              className="sm:col-span-2 lg:col-span-3 text-xs font-semibold uppercase tracking-[0.1em] mt-4"
              style={{ color: "var(--color-ink-muted)" }}
            >
              Deen library
            </h3>
            <Feature
              title="365-day fact bank"
              body="A human-curated Islamic fact, glossary term, and Arabic citation for every day of the year. No AI-generated rulings — just vetted content from authentic sources."
            />
            <Feature
              title="Dhikr counter"
              body="A tap-based tasbih counter with curated dhikr sequences from authenticated sources. Vibration feedback on each count, auto-advances through the sequence, and tracks your progress."
            />
            <Feature
              title="Hijri calendar"
              body="See the Islamic date alongside the Gregorian date everywhere — on the calendar, day view, and prayer pages. The Hijri date is computed locally and stays in sync as you navigate."
            />
            <Feature
              title="Qibla compass"
              body="Find the direction to the Kaaba from anywhere in the world. Smooth live compass on mobile with device sensors, static bearing on desktop. Shows exact degrees, cardinal direction, and distance to Mecca."
            />
            <Feature
              title="Mutashabih"
              body="Train the hardest part of hifdh: the verses that look alike. Three ranked modes built on a corpus of every repeated fragment in the Quran — pick the count, mark every home, choose the right ending."
            />
            <Feature
              title="99 Names of Allah"
              body="Browse all 99 names of Allah (Asma ul Husna) with Arabic script, transliteration, and English meanings. Search by name or meaning."
            />
            <Feature
              title="Talks library"
              body="Browse curated lectures and khutbahs from trusted speakers. External links only — no self-hosted audio. Filter by category and listen on the original platform."
            />
            <h3
              className="sm:col-span-2 lg:col-span-3 text-xs font-semibold uppercase tracking-[0.1em] mt-4"
              style={{ color: "var(--color-ink-muted)" }}
            >
              Your account
            </h3>
            <Feature
              title="Trusted device login"
              body="Sign in on your own phone or laptop — no password needed. Your device is remembered with a fingerprint, and you can revoke access anytime."
            />
            <Feature
              title="Human-check signup"
              body="A claw-machine mini-game verifies you're human — no privacy-invading tracking. Falls back automatically if the challenge doesn't load."
            />
            <Feature
              title="Your data stays yours"
              body="Prayer logs, goals, and study sessions are sealed to your account — cached pages and API responses are stamped per-user and wiped on logout, so nothing leaks to anyone else who touches your device. No ads, no tracking, ever."
            />
          </div>
        </div>
      </section>

      {/* ── Quote band — the verse, pinned up like a note ── */}
      <section
        className="land-torn px-6 py-24 sm:px-10 sm:py-32 lg:px-16"
        style={{
          backgroundColor: "var(--color-paper-2)",
        }}
      >
        <div className="mx-auto max-w-4xl text-center">
          <div
            className="land-card px-8 py-12 sm:px-14"
            style={{ "--tilt": "-0.8deg", "--land-delay": "0.15s" } as React.CSSProperties}
          >
            <div className="waqt-scale-in" style={{ animationDelay: "0.05s" }}>
              <p
                className="mb-6 text-3xl leading-relaxed sm:text-4xl"
                style={{ color: "var(--color-ink)", fontFamily: "var(--font-amiri)" }}
                dir="rtl"
              >
                إن الصلاة كانت على المؤمنين كتاباً موقوتاً
              </p>
            </div>
            <div className="waqt-fade-up" style={{ animationDelay: "0.15s" }}>
              <p
                className="land-hand text-xl font-semibold leading-tight tracking-tight sm:text-2xl"
                style={{ color: "var(--color-ink-soft)" }}
              >
                &ldquo;Prayer has been prescribed for the believers at fixed times.&rdquo;
              </p>
            </div>
            <div className="waqt-fade-up" style={{ animationDelay: "0.25s" }}>
              <p className="land-hand mt-6 text-sm" style={{ color: "var(--color-ink-muted)" }}>
                — Quran, An-Nisa 4:103
              </p>
            </div>
          </div>
        </div>
      </section>

      {/* ── FAQ — matches the FAQPage structured data above ── */}
      <section
        className="land-torn px-6 py-24 sm:px-10 sm:py-32 lg:px-16"
      >
        <div className="mx-auto max-w-2xl">
          <h2
            className="text-xs font-medium uppercase tracking-[0.1em]"
            style={{ color: "var(--color-ink-muted)" }}
          >
            Common questions
          </h2>
          <p className="land-margin mt-2">things people always ask first</p>
          <div className="mt-10 flex flex-col gap-10">
            <Faq
              q="What is Waqt?"
              a="Waqt is a prayer-centered life tracker — a calendar where the five daily prayers are fixed anchors and everything else (events, tasks, reminders) is scheduled around them. It combines prayer accountability check-ins with everyday planning."
            />
            <Faq
              q="Is Waqt free?"
              a="Yes. Prayer tracking is free forever — accountability is never gated behind a paywall."
            />
            <Faq
              q="Does Waqt work offline?"
              a="Yes. You can open the app, add events, log prayers, and adjust qadaa without internet. Changes queue locally and sync automatically when you reconnect."
            />
            <Faq
              q="Does Waqt show iqamah times for local masjids?"
              a="Yes. The masjid finder shows nearby masjids with iqamah and Jumu'ah times, sourced from mosque websites, community submissions, and public registries."
            />
          </div>
        </div>
      </section>

      {/* ── Letter close — signed like a note from the desk ── */}
      <section
        className="land-torn px-6 py-24 sm:px-10 sm:py-32 lg:px-16"
      >
        <div className="mx-auto max-w-2xl">
          <div
            className="land-card px-7 py-9 sm:px-10"
            style={{ "--tilt": "0.6deg", "--land-delay": "0.2s" } as React.CSSProperties}
          >
            <div className="waqt-fade-up">
              <p
                className="land-hand text-xl leading-relaxed sm:text-2xl"
                style={{ color: "var(--color-ink-soft)" }}
              >
                Waqt has grown into a full prayer-centered life tracker — calendar,
                prayer accountability, homework, goals, friends, and a daily fact
                bank. Prayer tracking will always be free. Create an account and
                start building your routine around the five prayers today.
              </p>
              <p
                className="land-hand mt-6 text-lg"
                style={{ color: "var(--color-ink-muted)" }}
              >
                — the Waqt desk
              </p>
            </div>
            <div className="waqt-fade-up mt-8 flex flex-wrap items-center justify-between gap-6" style={{ animationDelay: "0.1s" }}>
              <Link
                href="/signup"
                className="inline-flex items-center gap-2 text-base font-medium underline underline-offset-4"
                style={{ color: "var(--color-accent)" }}
              >
                Create your account
                <ArrowRight className="h-4 w-4" />
              </Link>
              <span className="land-stamp" aria-hidden="true">
                free
                <br />
                forever
              </span>
            </div>
          </div>
        </div>
      </section>
      </main>

      {/* ── Footer ── */}
      <footer
        className="border-t px-6 py-8 text-xs sm:px-10 lg:px-16"
        aria-label="Site footer"
        style={{
          borderColor: "var(--color-paper-3)",
          color: "var(--color-ink-muted)",
          paddingBottom: "calc(2rem + env(safe-area-inset-bottom))",
        }}
      >
        <div className="mx-auto flex max-w-5xl flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-baseline gap-2">
            <span>Waqt — a prayer-centered life tracker.</span>
            <span style={{ fontFamily: "var(--font-amiri)", opacity: 0.6 }} dir="rtl">
              وقت
            </span>
          </div>
          <nav className="flex flex-wrap items-center gap-x-4 gap-y-2" aria-label="Legal">
            <Link href="/privacy" className="transition-opacity hover:opacity-70" style={{ color: "var(--color-ink-muted)" }}>
              Privacy
            </Link>
            <Link href="/terms" className="transition-opacity hover:opacity-70" style={{ color: "var(--color-ink-muted)" }}>
              Terms
            </Link>
            <Link href="/cookies" className="transition-opacity hover:opacity-70" style={{ color: "var(--color-ink-muted)" }}>
              Cookies
            </Link>
            <Link href="/data-deletion" className="transition-opacity hover:opacity-70" style={{ color: "var(--color-ink-muted)" }}>
              Data Deletion
            </Link>
            <Link href="/support" className="transition-opacity hover:opacity-70" style={{ color: "var(--color-ink-muted)" }}>
              Support
            </Link>
            <ShareQrButton />
            <Link
              href="/sirat"
              className="transition-opacity hover:opacity-70"
              style={{ color: "var(--color-ink-muted)" }}
            >
              Halal Places
            </Link>
            <Link
              href="/admin/login"
              className="transition-opacity hover:opacity-70"
              style={{ color: "var(--color-ink-muted)" }}
            >
              Admin
            </Link>
          </nav>
        </div>
      </footer>
    </div>
  );
}

function Faq({ q, a }: { q: string; a: string }) {
  return (
    <div className="flex flex-col gap-2">
      <h3
        className="text-base font-semibold tracking-tight"
        style={{ color: "var(--color-ink)" }}
      >
        {q}
      </h3>
      <p
        className="text-sm leading-relaxed"
        style={{ color: "var(--color-ink-soft)" }}
      >
        {a}
      </p>
    </div>
  );
}

function Feature({ title, body }: { title: string; body: string }) {
  // Deterministic tilt — each index card sits slightly askew in the paper
  // skin and perfectly flat in classic.
  const tilt = (((title.length * 7) % 5) - 2) * 0.6;
  const delay = (title.length % 4) * 0.07;
  return (
    <div
      className="land-card flex flex-col gap-2 px-5 py-4"
      style={{ "--tilt": `${tilt}deg`, "--land-delay": `${0.1 + delay}s` } as React.CSSProperties}
    >
      <h2
        className="land-h2 text-lg font-semibold tracking-tight"
        style={{ color: "var(--color-ink)" }}
      >
        {title}
      </h2>
      <p
        className="text-sm leading-relaxed"
        style={{ color: "var(--color-ink-soft)" }}
      >
        {body}
      </p>
    </div>
  );
}

/* ── Pen doodles — stroke-only SVGs that read as margin drawings.
   All render in the accent ink; classic skin hides them via .land-doodle. */

function DoodleCrescent({ className = "", style }: { className?: string; style?: React.CSSProperties }) {
  return (
    <svg viewBox="0 0 64 64" fill="none" stroke="var(--color-accent)" strokeWidth="2.5" strokeLinecap="round" className={className} style={{ opacity: 0.5, ...style }} aria-hidden="true">
      <path d="M44 10a24 24 0 1 0 9 40 20 20 0 0 1-9-40z" />
      <path d="M50 14l1.6 4.2L56 19.8l-4.4 1.6L50 25.6l-1.6-4.2-4.4-1.6 4.4-1.6z" fill="var(--color-accent)" stroke="none" opacity="0.7" />
    </svg>
  );
}

function DoodleStar({ className = "", style }: { className?: string; style?: React.CSSProperties }) {
  return (
    <svg viewBox="0 0 32 32" fill="none" stroke="var(--color-warmth)" strokeWidth="2" strokeLinecap="round" className={className} style={{ opacity: 0.55, ...style }} aria-hidden="true">
      <path d="M16 3v26M3 16h26M7.5 7.5l17 17M24.5 7.5l-17 17" />
    </svg>
  );
}

function DoodleCompass({ className = "", style }: { className?: string; style?: React.CSSProperties }) {
  return (
    <svg viewBox="0 0 96 96" fill="none" stroke="var(--color-accent)" strokeWidth="2.5" strokeLinecap="round" className={className} style={{ opacity: 0.45, ...style }} aria-hidden="true">
      <circle cx="48" cy="48" r="40" />
      <path d="M48 14v8M48 74v8M14 48h8M74 48h8" />
      <path d="M60 36 42 54l-6 6 6-6zM60 36 54 42" />
      <path d="M60 36 42 54l-4.5 10.5L48 60l12-18-6 6z" fill="var(--color-accent)" opacity="0.5" stroke="none" />
      <text x="48" y="32" textAnchor="middle" fontSize="11" fill="var(--color-accent)" stroke="none" fontFamily="serif">N</text>
    </svg>
  );
}

function DoodleBeads({ className = "", style }: { className?: string; style?: React.CSSProperties }) {
  return (
    <svg viewBox="0 0 120 56" fill="none" stroke="var(--color-warmth)" strokeWidth="2" className={className} style={{ opacity: 0.5, ...style }} aria-hidden="true">
      <path d="M6 40c18-22 90-22 108 0" fill="none" />
      {[18, 34, 50, 66, 82, 98].map((cx) => (
        <circle key={cx} cx={cx} cy={cx === 50 || cx === 66 ? 24 : 27} r="6" />
      ))}
      <path d="M60 44v10M55 54h10" strokeLinecap="round" />
    </svg>
  );
}

function DoodleArch({ className = "", style }: { className?: string; style?: React.CSSProperties }) {
  return (
    <svg viewBox="0 0 56 80" fill="none" stroke="var(--color-accent)" strokeWidth="2.5" strokeLinecap="round" className={className} style={style} aria-hidden="true">
      <path d="M8 76V38C8 20 20 8 28 4c8 4 20 16 20 34v38" />
      <path d="M16 76V42c0-14 9-24 12-27 3 3 12 13 12 27v34" opacity="0.6" />
      <path d="M4 76h48" />
    </svg>
  );
}

function DoodleUnderline({ className = "", style }: { className?: string; style?: React.CSSProperties }) {
  return (
    <svg viewBox="0 0 160 24" fill="none" stroke="var(--color-accent)" strokeWidth="2.5" strokeLinecap="round" className={className} style={{ opacity: 0.5, ...style }} aria-hidden="true">
      <path d="M4 14c30-8 60 8 90 0s50-6 62-2" />
    </svg>
  );
}
