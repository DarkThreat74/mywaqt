import { redirect } from "next/navigation";
import Link from "next/link";
import { cookies } from "next/headers";
import { unstable_cache } from "next/cache";
import { getSession } from "@/lib/auth/session";
import { eq } from "drizzle-orm";
import { db, schema } from "@/lib/db/client";
import { Calendar, Settings, Flame, NotebookPen } from "lucide-react";
import ServiceWorkerRegister from "@/components/sw-register";
import NotificationScheduler from "@/components/notification-scheduler";
import BiometricGate from "@/components/biometric-gate";
import WorkoutPill from "@/components/WorkoutPill";
import DeepLinkHandler from "@/components/deep-link-handler";
import PendingInvite from "@/components/pending-invite";
import HandleClaim from "@/components/handle-claim";
import ToolsMenu from "@/components/tools-menu";
import { NotificationBell, NotificationTray } from "@/components/notification-center";
import DuaToast from "@/components/dua-toast";
import FunFactPopup from "@/components/fun-fact-popup";
import BirthdayAlerter from "@/components/birthday-alerter";
import FloatingDock from "@/components/floating-dock";
import GlobalReciteToast from "@/features/quran-tester/GlobalReciteToast";
import { isFeedbackEnabled } from "@/lib/app-settings";
import OfflineDot from "@/components/offline-dot";
import NavLink from "@/components/nav-link";
import RouteFocus from "@/components/route-focus";
import { AudioPlayerProvider } from "@/components/audio-player-context";
import GlobalAudioPlayer from "@/components/global-audio-player";
import LogoutButton from "@/components/logout-button";
import SyncStatus from "@/components/sync-status";
import UserStamp from "@/components/user-stamp";
import ThemeGuard from "@/components/theme-guard";
import PrefsSync from "@/components/prefs-sync";
import { SoundscapeProvider } from "@/components/soundscape-context";
import StudySession from "@/components/study-session";
import SidebarSalah from "@/components/sidebar-salah";
import OnboardingGuard from "@/components/onboarding-guard";
import ShellMode from "@/components/shell-mode";
import Deferred from "@/components/deferred";
import SalahGuardSync from "@/components/salah-guard-sync";
import SketchbookFx from "@/components/sketchbook-fx";
import LiveSkyGlyph from "@/components/sky-glyph";

// Force dynamic — prevents static prerender + CSP nonce conflicts
export const dynamic = "force-dynamic";

// unstable_cache memoizes the onboarding/settings check per user for 60s
// across requests — the layout re-executes on every client-side navigation,
// so without this every tab click cost two extra Neon round-trips.
interface UserGate {
  needsSettings: boolean;
  onboardingCompleted: boolean;
  onboardingStep: string | null;
}

const getUserGate = (userId: string): Promise<UserGate> =>
  unstable_cache(
    async (): Promise<UserGate> => {
      try {
        const [userRows, settingsRows] = await Promise.all([
          db
            .select({
              displayName: schema.users.displayName,
              onboardingCompleted: schema.users.onboardingCompleted,
              onboardingStep: schema.users.onboardingStep,
              createdAt: schema.users.createdAt,
            })
            .from(schema.users)
            .where(eq(schema.users.id, userId))
            .limit(1),
          db
            .select({
              latitude: schema.prayerSettings.latitude,
              longitude: schema.prayerSettings.longitude,
              calculationMethod: schema.prayerSettings.calculationMethod,
              madhab: schema.prayerSettings.madhab,
            })
            .from(schema.prayerSettings)
            .where(eq(schema.prayerSettings.userId, userId))
            .limit(1),
        ]);

        const [user] = userRows;
        const [settings] = settingsRows;
        // Legacy accounts (joined before onboarding existed — same >24h rule
        // the wizard uses for its "we know you" banner) are grandfathered in:
        // mark them completed on first load so they never see the wizard or
        // the quiz. New accounts still onboard normally. An account WITHOUT
        // prayer settings isn't legacy at all — it's someone who abandoned
        // the wizard; auto-completing them would brick their prayer setup.
        if (user && !user.onboardingCompleted && settings &&
            user.createdAt && Date.now() - new Date(user.createdAt).getTime() > 24 * 60 * 60 * 1000) {
          await db
            .update(schema.users)
            .set({ onboardingCompleted: true, onboardingStep: "done" })
            .where(eq(schema.users.id, userId))
            .catch(() => { /* flag flips next load — still treated as done below */ });
          user.onboardingCompleted = true;
        }
        const needsSettings =
          !user?.displayName ||
          !settings ||
          !settings.latitude ||
          !settings.longitude ||
          !settings.calculationMethod ||
          !settings.madhab;
        return {
          needsSettings,
          onboardingCompleted: user?.onboardingCompleted ?? false,
          onboardingStep: user?.onboardingStep ?? null,
        };
      } catch {
        return { needsSettings: false, onboardingCompleted: true, onboardingStep: null };
      }
    },
    ['needs-settings', userId],
    // Tagged so /api/onboarding/* writes can revalidateTag it instantly —
    // otherwise a just-completed user bounces back to /onboarding for up to
    // 60s (the "endless onboarding" bug).
    { revalidate: 60, tags: [`user-gate-${userId}`] }
  )();

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const session = await getSession();
  // Route through the logout GET — it deletes the cookie before landing on
  // /login. A plain /login redirect loops forever for server-revoked
  // sessions (valid JWT, dead sessionsValidAfter): the proxy sees the
  // still-valid token and bounces back here.
  if (!session) redirect("/api/auth/logout");

  // Kick both cached lookups in parallel instead of serializing round-trips.
  const gateP = getUserGate(session.userId);
  const feedbackEnabledP = isFeedbackEnabled();
  const gate = await gateP;
  const feedbackEnabled = await feedbackEnabledP;
  const needsSettings = gate.needsSettings;

  // Completion cookie hint — when the cached gate is stale (failed tag
  // revalidation, replication lag) the DB flag can lag up to 60s. The
  // cookie is written by /api/onboarding/complete and bound to this uid,
  // so it can only ever vouch for the account that actually finished.
  const onbdCookie = (await cookies()).get("waqt-onbd")?.value;
  const onboardingCompleted =
    gate.onboardingCompleted || onbdCookie === session.userId;

  const navItems = [
    { label: "Calendar", href: "/calendar/day", icon: Calendar, alert: false },
    { label: "Prayer", href: "/prayer", icon: Flame, alert: false },
    { label: "Planner", href: "/goals", icon: NotebookPen, alert: false },
    { label: "Settings", href: "/settings", icon: Settings, alert: needsSettings },
  ];

  return (
    <AudioPlayerProvider>
    <SoundscapeProvider>
    <OnboardingGuard completed={onboardingCompleted} step={gate.onboardingStep} userId={session.userId} />
    <ShellMode />
    <div data-app-root className="flex min-h-dvh w-full overflow-x-hidden" style={{ backgroundColor: "var(--color-paper)" }}>
      {/* Prototype pen-outline filters. They only render when the sketchbook
          skin opt-in applies filter:url(#…) to a drawn element. */}
      <svg className="sk-defs" width="0" height="0" aria-hidden="true" focusable="false">
        <defs>
          <filter id="rough" x="-5%" y="-5%" width="110%" height="110%">
            <feTurbulence type="fractalNoise" baseFrequency="0.035" numOctaves="2" result="n" />
            <feDisplacementMap in="SourceGraphic" in2="n" scale="1.6" />
          </filter>
          <filter id="roughB" x="-5%" y="-5%" width="110%" height="110%">
            <feTurbulence type="fractalNoise" baseFrequency="0.035" numOctaves="2" result="n" />
            <feDisplacementMap in="SourceGraphic" in2="n" scale="1.9" />
          </filter>
          <filter id="roughC" x="-5%" y="-5%" width="110%" height="110%">
            <feTurbulence type="fractalNoise" baseFrequency="0.035" numOctaves="2" result="n" />
            <feDisplacementMap in="SourceGraphic" in2="n" scale="1.5" />
          </filter>
          <filter id="roughS" x="-10%" y="-10%" width="120%" height="120%">
            <feTurbulence type="fractalNoise" baseFrequency="0.06" numOctaves="2" result="n" />
            <feDisplacementMap in="SourceGraphic" in2="n" scale="0.9" />
          </filter>
        </defs>
      </svg>
      {/* ── Skip link for keyboard users (WCAG 2.4.1) ── */}
      <a href="#main-content" className="skip-link">
        Skip to main content
      </a>

      {/* ── Desktop sidebar ── */}
      <aside
        className="sk-chrome-classic app-chrome fixed left-0 top-0 bottom-0 hidden w-56 flex-col border-r lg:flex"
        style={{ borderColor: "var(--color-paper-3)", backgroundColor: "var(--color-paper)" }}
        aria-label="Primary navigation"
      >
        <div className="flex items-center px-6 py-6">
          <Link href="/calendar/day" className="text-lg font-semibold tracking-tight transition-opacity hover:opacity-70" style={{ color: "var(--color-ink)" }}>
            Waqt
          </Link>
          <OfflineDot />
          <span className="ml-auto"><LiveSkyGlyph /></span>
        </div>

        <nav className="flex flex-1 flex-col gap-1 px-3" aria-label="Main">
          {navItems.map((item) => (
            <NavItem key={item.href} {...item} />
          ))}
        </nav>

        {/* Tools + Logout — pinned to bottom; salah status rides on top */}
        <div className="px-3 pb-6">
          <SidebarSalah />
          <div className="flex items-center gap-1">
            <div className="min-w-0 flex-1"><ToolsMenu variant="sidebar" /></div>
            <NotificationBell feedbackEnabled={feedbackEnabled} />
          </div>
          <LogoutButton />
        </div>
      </aside>

      {/* ── Main content area ── */}
      <div className="app-main flex min-w-0 flex-1 flex-col lg:pl-56">
        {/* Mobile top bar */}
        <header
          className="sk-bar0 sk-shell-only app-chrome hidden"
        >
          <Link href="/calendar/day" className="sk-brand" style={{ color: "var(--color-ink)" }}>
            Waqt
            <OfflineDot />
          </Link>
          <div className="sk-ib">
            <LiveSkyGlyph />
            <NotificationBell feedbackEnabled={feedbackEnabled} />
            <ToolsMenu />
          </div>
        </header>
        <header
          className="sk-chrome-classic app-chrome sticky top-0 z-40 flex items-center justify-between border-b px-4 py-3 lg:hidden"
          style={{
            borderColor: "var(--color-paper-3)",
            // backdrop-blur removed on mobile — iOS Safari pays a real GPU
            // cost per frame on fixed blurred chrome (the tap-hitch source).
            backgroundColor: "color-mix(in oklab, var(--color-paper) 96%, transparent)",
            paddingTop: "calc(0.75rem + env(safe-area-inset-top))",
          }}
        >
          <span className="flex items-center gap-2">
            <Link href="/calendar/day" className="text-base font-semibold tracking-tight transition-opacity hover:opacity-70" style={{ color: "var(--color-ink)" }}>
              Waqt
            </Link>
            <OfflineDot />
          </span>
          <div className="flex items-center gap-1">
            <LiveSkyGlyph />
            <NotificationBell feedbackEnabled={feedbackEnabled} />
            <ToolsMenu />
          </div>
        </header>

        {/* Page content */}
        {/* Bottom padding lives in globals.css (main#main-content) — it adds
            nav + safe-area + player-bar height; a Tailwind pb-* here loses to
            that ID selector anyway. */}
        {/* tabIndex={-1} lets the skip link and RouteFocus move keyboard
            focus here — a <main> isn't focusable without it. */}
        <main id="main-content" tabIndex={-1} className="min-w-0 flex-1 overflow-x-hidden outline-none">
          <BiometricGate>{children}</BiometricGate>
        </main>
        <WorkoutPill />
      </div>

      {/* ── Mobile bottom nav ── */}
      <nav
        className="sk-tabs sk-shell-only app-chrome hidden"
        aria-label="Primary navigation"
      >
        <span className="sk-rbrand">
          Waqt
          <OfflineDot />
        </span>
        {navItems.map((item) => (
          <SketchNavItem key={item.href} {...item} />
        ))}
      </nav>
      <nav
        className="sk-chrome-classic app-chrome fixed bottom-0 left-0 right-0 z-40 flex items-center justify-around border-t lg:hidden"
        style={{
          borderColor: "var(--color-paper-3)",
          backgroundColor: "color-mix(in oklab, var(--color-paper) 96%, transparent)",
          paddingBottom: "env(safe-area-inset-bottom)",
        }}
        aria-label="Mobile navigation"
      >
        {navItems.map((item) => (
          <MobileNavItem key={item.href} {...item} />
        ))}
      </nav>

      {/* Service worker + notification scheduler + deep links + fun fact popup */}
      <ServiceWorkerRegister />
      <RouteFocus />
      <GlobalReciteToast />
      <UserStamp userId={session.userId} />
      <ThemeGuard />
      <SyncStatus />
      <NotificationScheduler />
      <DeepLinkHandler />
      <PrefsSync />
      <SketchbookFx />
      {/* Floating UI — hidden on bare-shell routes (onboarding, guide) */}
      <div className="app-chrome contents">
        {/* Popups/trays render null until triggered — mounting them at idle
            keeps their hydration cost out of the first-tap window. */}
        <Deferred>
          <PendingInvite />
          <HandleClaim />
          <NotificationTray />
          <DuaToast />
          <FunFactPopup />
          <BirthdayAlerter />
        </Deferred>
        {/* Unified floating dock — study timer, sounds, talks, feedback segments */}
        <FloatingDock />

        {/* Global audio player — survives route changes for background playback */}
        <GlobalAudioPlayer />

        {/* Vox study session — overlay + floating bubble, survives navigation */}
        <StudySession />

        {/* Salah Guard — headless sync feeding the native all-app blocker
            with today's prayer windows. No UI of its own. */}
        <SalahGuardSync />
      </div>
    </div>
    </SoundscapeProvider>
    </AudioPlayerProvider>
  );
}

function NavItem({ label, href, icon: Icon, alert }: { label: string; href: string; icon: React.ComponentType<{ className?: string; style?: React.CSSProperties }>; alert?: boolean }) {
  return (
    <NavLink
      href={href}
      className="flex items-center gap-3 rounded-lg px-3 py-2.5 text-sm font-medium transition-colors hover:bg-[var(--color-paper-2)]"
      style={{ color: "var(--color-ink-soft)" }}
      activeStyle={{ color: "var(--color-ink)", backgroundColor: "var(--color-paper-2)" }}
    >
      <span className="relative">
        <Icon className="h-4 w-4" style={{ color: "var(--color-ink-muted)" }} />
        {alert && (
          <span
            className="absolute -right-1 -top-1 h-2 w-2 rounded-full"
            style={{ backgroundColor: "#dc2626" }}
            aria-label="Action needed"
          />
        )}
      </span>
      {label}
    </NavLink>
  );
}

function SketchNavItem({ label, href, icon: Icon, alert }: { label: string; href: string; icon: React.ComponentType<{ className?: string; style?: React.CSSProperties }>; alert?: boolean }) {
  return (
    <NavLink href={href} className="sk-tab">
      <span className="relative">
        <Icon className="sk-tab-icon" />
        {alert && <span className="sk-tab-alert" aria-label="Action needed" />}
      </span>
      <span className="sk-tab-label">{label.toLowerCase()}</span>
    </NavLink>
  );
}

function MobileNavItem({ label, href, icon: Icon, alert }: { label: string; href: string; icon: React.ComponentType<{ className?: string; style?: React.CSSProperties }>; alert?: boolean }) {
  return (
    <NavLink
      href={href}
      className="flex min-w-0 flex-1 flex-col items-center gap-1 py-3 text-[11px] font-medium"
      style={{ color: "var(--color-ink-muted)", minHeight: 44 }}
      activeStyle={{ color: "var(--color-accent)" }}
    >
      <span className="relative">
        <Icon className="h-5 w-5" />
        {alert && (
          <span
            className="absolute -right-1.5 -top-0.5 h-2 w-2 rounded-full"
            style={{ backgroundColor: "#dc2626" }}
            aria-label="Action needed"
          />
        )}
      </span>
      <span className="truncate">{label}</span>
    </NavLink>
  );
}
