import Link from "next/link";
import { ArrowLeft } from "lucide-react";
import UnregisterServiceWorker from "@/components/sw-unregister";

export const dynamic = "force-dynamic";

export default function AuthLayout({ children }: { children: React.ReactNode }) {
  return (
    <div
      className="flex min-h-dvh flex-col"
      style={{
        paddingTop: "env(safe-area-inset-top)",
        backgroundColor: "var(--color-paper-2)",
      }}
    >
      <UnregisterServiceWorker />
      {/* Back button — top left, always visible on auth pages */}
      <div className="px-6 pt-6">
        <Link
          href="/"
          className="inline-flex items-center gap-1.5 text-sm font-medium transition-opacity hover:opacity-70"
          style={{ color: "var(--color-ink-muted)" }}
        >
          <ArrowLeft className="h-4 w-4" />
          Back
        </Link>
      </div>

      {/* Centered auth content — a letter sheet on the desk */}
      <div
        className="flex flex-1 items-center justify-center px-5 py-10"
        style={{ paddingBottom: "env(safe-area-inset-bottom)" }}
      >
        <div className="w-full max-w-sm">
          {/* Brand mark */}
          <div className="mb-6 flex items-center justify-center gap-2.5">
            <span
              className="text-[22px] font-semibold tracking-tight"
              style={{ color: "var(--color-ink)" }}
            >
              Waqt
            </span>
            <span
              className="text-xl"
              dir="rtl"
              style={{ color: "var(--color-accent)" }}
              aria-hidden
            >
              وقت
            </span>
          </div>
          <div
            className="rounded-2xl border px-6 py-7 shadow-sm sm:px-8"
            style={{
              borderColor: "var(--color-paper-3)",
              backgroundColor: "var(--color-paper)",
            }}
          >
            {children}
          </div>
          <p
            className="mt-5 text-center text-[11px] leading-relaxed"
            style={{ color: "var(--color-ink-muted)" }}
          >
            Prayer accountability stays free forever.
          </p>
        </div>
      </div>
    </div>
  );
}
