import type { Metadata } from "next";
import Link from "next/link";
import { SUPPORT_EMAIL, SITE_URL } from "@/lib/site-config";
import LegalLayout from "@/components/legal-layout";

export const metadata: Metadata = {
  title: "Privacy Policy — Waqt",
  description: "How Waqt collects, uses, shares, and deletes personal data",
  robots: { index: true, follow: true },
  alternates: { canonical: `${SITE_URL}/privacy` },
};

export const dynamic = "force-static";

const body = "text-sm leading-relaxed";
const bodyStyle = { color: "var(--color-ink-soft)" } as const;
const linkStyle = { color: "var(--color-accent)" } as const;

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="mb-7">
      <h2 className="mb-2 text-lg font-semibold">{title}</h2>
      <div className={`${body} space-y-3`} style={bodyStyle}>{children}</div>
    </section>
  );
}

function MailLink() {
  return <a href={`mailto:${SUPPORT_EMAIL}`} className="font-medium underline" style={linkStyle}>{SUPPORT_EMAIL}</a>;
}

export default function PrivacyPolicyPage() {
  return (
    <LegalLayout title="Privacy Policy" updatedAt="December 2026">
      <p className={`${body} mb-7`} style={bodyStyle}>
        Waqt is a prayer-centered life tracker. Because prayer, health, location,
        messages, and personal routines can be sensitive, this policy is organized
        around the actual data Waqt stores. We collect the information needed to
        run the features you use; we do not sell personal data or use advertising
        trackers.
      </p>

      <Section title="1. Account and identity">
        <ul className="ml-5 list-disc space-y-1.5">
          <li>Email address and a password hash (we never store your plain-text password).</li>
          <li>Display name, optional first name, last name, middle initial, and profile photo.</li>
          <li>Optional phone number and its verification status.</li>
          <li>Account role, subscription tier, onboarding state, hidden tabs, UI preferences, and scheduled-deletion state.</li>
          <li>Security records such as session invalidation time, trusted-device fingerprint hashes, failed-login attempts, pending-signup records, and hashed verification/reset tokens.</li>
        </ul>
        <p>
          Passwords, verification links, reset links, and share links are generated
          as secrets but stored only as hashes where the app can use a hash instead
          of the raw value.
        </p>
      </Section>

      <Section title="2. Location, prayer settings, and religious practice">
        <ul className="ml-5 list-disc space-y-1.5">
          <li>Prayer location latitude/longitude, timezone, calculation method, madhab, and related app preferences.</li>
          <li>Cached daily prayer times, iqamah information you submit for a masjid, and optional masjid/source records.</li>
          <li>Prayer check-ins, assumed-prayed resolutions, masjid attendance, sunnah logs, qadaa balances and history, and optional lifecycle fields such as baligh date.</li>
          <li>Hayd period start/end dates when you use that feature.</li>
          <li>Your prayer code, prayer-friend connections, blocks, reminders, cheers, streak/completion records, and the visibility choices that control what accepted friends can see.</li>
        </ul>
        <p>
          These records can reveal religious practice and health-related routines.
          They are private by default and are only shown to friends or public-link
          viewers according to the controls described below.
        </p>
      </Section>

      <Section title="3. Calendar, planning, and productivity data">
        <ul className="ml-5 list-disc space-y-1.5">
          <li>Calendar events, recurrence rules, notes/details, colors, public-sharing flags, reminder settings, and optional place or friend tags.</li>
          <li>Goals, target dates, progress, tags, checklists, sharing tokens, classes, homework/subtasks, grades, habits and logs, chores, notes, study blocks, block assignments, and study-session history.</li>
          <li>Subscription/expense entries you enter manually, including company, plan, amounts, dates, places, free-text details, and optional receipt photos.</li>
          <li>Feedback reports, including your message, page path, viewport, theme, user agent, and a limited UI context snapshot so we can reproduce the issue.</li>
        </ul>
        <p>
          Do not put secrets, passwords, payment-card numbers, or other people&apos;s
          sensitive information into free-text fields, notes, feedback, or contact
          imports.
        </p>
      </Section>

      <Section title="4. Friends, contacts, birthdays, and messages">
        <ul className="ml-5 list-disc space-y-1.5">
          <li>Friend records you create or import: names, relationship/group labels, optional phone number, notes, questionnaire answers, closeness score, photos, and photo history.</li>
          <li>Birthdays, optional birth year, categories, linked friends, and reminder choices.</li>
          <li>One-to-one friend messages, reply references, delivery/read timestamps, and deleted-message state.</li>
          <li>Friend-profile share tokens. A public profile link exposes only the friend&apos;s name, group label, met tag, and selected photos; private notes, phone, birthday, detailed meeting notes, and questionnaire answers are not published.</li>
        </ul>
        <p>
          You are responsible for having permission to store other people&apos;s
          information in Waqt. Contact names, photos, birthdays, notes, and phone
          numbers can belong to people who do not use Waqt.
        </p>
      </Section>

      <Section title="5. Media, device sensors, and feature-specific data">
        <ul className="ml-5 list-disc space-y-1.5">
          <li>Camera access is used only when you open camera features such as guided workout photos. Workout photos, pose landmarks, photo analysis, notes, weight, and body metrics are stored for your account when you save them.</li>
          <li>Microphone access is used for recitation/listening features only after you start them. Curated reference audio may be streamed from storage; your speech is used to provide the feature and is not sold or used for advertising.</li>
          <li>Motion/orientation access can be used for the Qibla compass on devices that support it.</li>
          <li>Quran challenge/tester progress, mistakes, ratings, match history, mushaf downloads, talk progress, downloaded audio state, and recitation mistakes are stored or synced so the features work across devices.</li>
          <li>Workout plans, sessions, sets, readiness check-ins, rest times, pain/technique flags, and photos are stored when you use the workout tools.</li>
          <li>Android scroll-counter data can include package names, usage seconds, sessions, scroll distance, hourly buckets, and device-local dates. The accessibility overlay runs locally; those statistics sync only when the feature is enabled.</li>
        </ul>
      </Section>

      <Section title="6. Sharing and visibility controls">
        <p>
          Waqt has several different sharing systems; they do not share the same
          data.
        </p>
        <ul className="ml-5 list-disc space-y-1.5">
          <li><strong>Prayer friends</strong> are accepted accounts that can see the prayer information you allow in settings, such as streaks, today&apos;s status, or sunnah details.</li>
          <li><strong>Friend messages</strong> are visible only to the two accepted prayer friends in the conversation.</li>
          <li><strong>Public calendar links</strong> expose a read-only view within the date range and detail settings you choose. Events marked private or detail-disabled are masked.</li>
          <li><strong>Shared goal links</strong> expose the selected goal view to anyone who has the link until revoked.</li>
          <li><strong>Friend-profile links</strong> expose the limited profile fields listed above until revoked.</li>
          <li><strong>Masjid iqamah submissions</strong> are community data. If your account is deleted, the submitted iqamah information can remain attached to the masjid, with your account attribution removed.</li>
        </ul>
        <p>
          Anyone holding a live public link can view what that link was designed
          to reveal. Revoking a link stops future access through that URL.
        </p>
      </Section>

      <Section title="7. Push, email, and other notifications">
        <ul className="ml-5 list-disc space-y-1.5">
          <li>Notification preferences, per-prayer overrides, quiet/delivery choices, and in-app notification history.</li>
          <li>Web Push endpoint and encryption keys, or an APNs/FCM token when you use a native app.</li>
          <li>Emails needed to verify signup or reset a password.</li>
        </ul>
        <p>
          Push notifications are opt-in and can be disabled in Settings or your
          browser/device settings. The current product stores SMS-related
          preferences where they exist, but prayer reminders are delivered through
          push unless SMS sending is explicitly enabled in a future release.
        </p>
      </Section>

      <Section title="8. Offline storage and service-worker caching">
        <p>
          Waqt is offline-first. Your browser stores encrypted-session and cached
          app data in cookies, local storage, IndexedDB, and the Cache API. That
          can include pages, prayer times/logs, calendar data, goals, homework,
          talk downloads, queued writes, and feature preferences.
        </p>
        <p>
          Offline writes are queued locally and replayed when you reconnect. On
          shared devices, sign out and clear site data when you are finished; the
          service worker is designed to remove private cached data on logout, but
          clearing browser storage is the safest final step.
        </p>
      </Section>

      <Section title="9. Third-party services">
        <p>Waqt uses service providers only to operate the product:</p>
        <ul className="ml-5 list-disc space-y-1.5">
          <li><strong>Vercel</strong> hosts the web app and scheduled jobs.</li>
          <li><strong>Neon/PostgreSQL</strong> stores account and app data.</li>
          <li><strong>Resend</strong> sends verification and password-reset email when configured.</li>
          <li><strong>Cloudflare Turnstile</strong> can verify that signup traffic is human.</li>
          <li><strong>Cloudflare R2</strong> stores curated talks, recitation clips, and engine/media assets.</li>
          <li><strong>Web Push, Apple APNs, and Google FCM</strong> deliver notifications you enable.</li>
          <li><strong>AlAdhan</strong> supplies prayer-time calculations.</li>
          <li><strong>OpenStreetMap/Nominatim, Overpass, OSRM, CARTO/OpenFreeMap, and api.latlng.work</strong> provide place search, map, routing, masjid lookup, and timezone lookup data.</li>
          <li><strong>OpenRouter</strong> may be used when you request the optional Vox study-plan feature. It receives the assignment titles and limited study context needed to produce that plan.</li>
        </ul>
        <p>
          These providers process data under their own policies. We send the data
          needed for the requested feature, not advertising profiles.
        </p>
      </Section>

      <Section title="10. Data retention">
        <p>
          We keep account data while your account exists. Some data has specific
          lifecycle behavior:
        </p>
        <ul className="ml-5 list-disc space-y-1.5">
          <li>Prayer-log rows are periodically packed into an account-owned archive so older history remains available without keeping the hot table unbounded.</li>
          <li>Pending signups, reset tokens, share tokens, login attempts, in-app notifications, and expired push subscriptions are removed or expire according to their purpose.</li>
          <li>Local IndexedDB caches are age-pruned, but old entries can remain on a device until browser data is cleared.</li>
          <li>Server, hosting, and provider logs/backups may retain limited operational data for their normal retention window.</li>
        </ul>
      </Section>

      <Section title="11. Deletion and export">
        <p>
          You can delete your account from Settings → Advanced. Deletion is
          scheduled with a 5-hour grace period that you can cancel before it ends.
          After deletion, your account and associated rows are removed, except
          community masjid iqamah submissions described above and limited records
          we must retain for security, fraud prevention, legal compliance, or
          backup expiry.
        </p>
        <p>
          For a data export or deletion help, email <MailLink /> or see the{" "}
          <Link href="/data-deletion" className="font-medium underline" style={linkStyle}>data deletion guide</Link>.
        </p>
      </Section>

      <Section title="12. Security">
        <p>
          Waqt uses HTTPS, HttpOnly session cookies, hashed passwords and sensitive
          tokens, rate limits, CSRF origin checks, ownership-scoped database
          queries, nonce-based Content Security Policy, hashed device/session
          identifiers, and account-scoped service-worker caches. No system can be
          perfectly secure; if you believe your account or a share link is
          compromised, revoke the link or contact us immediately.
        </p>
      </Section>

      <Section title="13. Your rights and choices">
        <p>
          Depending on where you live, you may have rights to access, correct,
          export, restrict, object to, or delete personal data. You can exercise
          many choices directly in the app: edit or delete records, change privacy
          and notification settings, revoke public links, clear browser storage,
          disable browser permissions, or delete the account. For anything else,
          email <MailLink />.
        </p>
      </Section>

      <Section title="14. Children">
        <p>
          Waqt is not directed to children under 13, and we do not knowingly
          collect their personal data. If you believe a child under 13 has created
          an account or been added to someone&apos;s records, contact <MailLink /> so
          the data can be reviewed and removed where appropriate.
        </p>
      </Section>

      <Section title="15. International processing and policy changes">
        <p>
          Service providers may process data in countries other than where you
          live. Where required, we rely on appropriate safeguards for those
          transfers. We may update this policy as features change; material
          changes will be announced in-app or by another reasonable notice before
          they take effect.
        </p>
      </Section>

      <Section title="16. Contact">
        <p>
          Privacy questions, export requests, or security reports: <MailLink />.
        </p>
      </Section>
    </LegalLayout>
  );
}
