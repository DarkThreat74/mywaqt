"use client";

import { useState, useRef, useImperativeHandle, forwardRef, useEffect } from "react";
import { publicEnv } from "@/lib/env.public";
import { TurnstileWidget, type TurnstileWidgetHandle } from "./turnstile-widget";
import { ClawCaptcha, type ToyId } from "playcaptcha";
import "playcaptcha/clawcaptcha.css";

export type CaptchaHandle = TurnstileWidgetHandle & {
  reset: () => void;
};

interface CaptchaWidgetProps {
  onVerify: (token: string) => void;
  onExpire?: () => void;
  onError?: (errorCode?: string) => void;
  onTimeout?: () => void;
  action?: string;
  theme?: "light" | "dark" | "auto";
}

const TOYS: ToyId[] = ["duck", "bear", "panda", "bunny", "dino", "penguin", "fox", "frog", "whale", "cat", "puppy", "unicorn"];

function randomToy(): ToyId {
  return TOYS[Math.floor(Math.random() * TOYS.length)];
}

/**
 * Unified captcha widget:
 * - If NEXT_PUBLIC_TURNSTILE_ENABLED is "true" AND a site key is set, uses
 *   Cloudflare Turnstile.
 * - Otherwise, uses playcaptcha (claw machine grab-the-toy challenge).
 *
 * Safety net: if Turnstile is enabled but doesn't produce a token within 8
 * seconds, the widget automatically falls back to playcaptcha so the user
 * is never stuck on a blank/broken captcha.
 *
 * The onVerify callback receives a token string:
 * - Turnstile: the real cf-turnstile-response token
 * - Play captcha: a synthetic "playcaptcha-verified" token so the server
 *   knows the user solved the interactive challenge.
 */
export const CaptchaWidget = forwardRef<CaptchaHandle, CaptchaWidgetProps>(
  function CaptchaWidget(props, ref) {
    const wantsTurnstile = publicEnv.turnstileEnabled && Boolean(publicEnv.turnstileSiteKey);
    const [useTurnstile, setUseTurnstile] = useState(wantsTurnstile);
    const [showFallbackLink, setShowFallbackLink] = useState(false);
    const turnstileRef = useRef<TurnstileWidgetHandle>(null);
    const [targetToy, setTargetToy] = useState<ToyId>(randomToy);
    const verifiedRef = useRef(false);
    const wrapRef = useRef<HTMLDivElement>(null);
    const [capH, setCapH] = useState<number | undefined>(undefined);

    // The widget's internals run on a fixed 380px coordinate space — the
    // claw track, toys and tray are all absolute pixel positions. Shrinking
    // the container clips the stage and misaligns the claw; the only safe
    // way to fit small screens is to scale the whole stage as one unit.
    // `zoom` (not transform) — the widget animates its own inline transform
    // on mount, and overwriting it leaves the stage frozen at opacity: 0.
    useEffect(() => {
      const wrap = wrapRef.current;
      const cap = wrap?.querySelector<HTMLElement>(".clawcap");
      if (!wrap || !cap) return;
      const apply = () => {
        const s = Math.min(1, wrap.clientWidth / 380);
        cap.style.zoom = String(s);
        setCapH(Math.round(cap.offsetHeight));
      };
      const ro = new ResizeObserver(apply);
      ro.observe(wrap);
      ro.observe(cap);
      apply();
      // Failsafe: the widget's enter animation is framer-motion driven by
      // rAF. In starved WebViews (backgrounded/occluded) it never runs and
      // the stage sits at opacity: 0 forever — force it visible.
      const showTimer = setTimeout(() => {
        if (getComputedStyle(cap).opacity === "0") {
          cap.style.opacity = "1";
        }
      }, 1200);
      return () => {
        ro.disconnect();
        clearTimeout(showTimer);
      };
    }, [useTurnstile]);

    // If Turnstile doesn't verify within 8s, show a fallback link
    useEffect(() => {
      if (!useTurnstile) return;
      const timer = setTimeout(() => {
        if (!verifiedRef.current) {
          setShowFallbackLink(true);
        }
      }, 8000);
      return () => clearTimeout(timer);
    }, [useTurnstile]);

    // Track when verification happens so we don't show the fallback
    // (verifiedRef is set in handleVerify, no effect needed)

    useImperativeHandle(ref, () => ({
      reset: () => {
        if (useTurnstile) {
          turnstileRef.current?.reset();
          setShowFallbackLink(false);
          verifiedRef.current = false;
        } else {
          // Reset play captcha by picking a new target toy (forces re-render)
          setTargetToy(randomToy());
        }
      },
    }));

    // Wrap onVerify to track that verification happened
    const handleVerify = (token: string) => {
      verifiedRef.current = true;
      props.onVerify(token);
    };

    if (useTurnstile) {
      return (
        <div className="flex flex-col items-center gap-3 w-full">
          <TurnstileWidget
            ref={turnstileRef}
            onVerify={handleVerify}
            onExpire={props.onExpire}
            onError={() => {
              // On Turnstile error, immediately fall back to playcaptcha
              setUseTurnstile(false);
              setShowFallbackLink(false);
            }}
            onTimeout={() => {
              // On Turnstile timeout, immediately fall back to playcaptcha
              setUseTurnstile(false);
              setShowFallbackLink(false);
            }}
            action={props.action}
            theme={props.theme}
          />
          {showFallbackLink && (
            <button
              type="button"
              onClick={() => setUseTurnstile(false)}
              className="text-xs font-medium underline underline-offset-4 transition-opacity hover:opacity-70"
              style={{ color: "var(--color-ink-muted)" }}
            >
              Having trouble? Use game verification instead
            </button>
          )}
        </div>
      );
    }

    // Fallback: playcaptcha (claw machine)
    return (
      <div className="waqt-captcha-wrap flex flex-col items-center gap-3 w-full">
        {/* Plain-language instructions — the widget's own hint is tiny and
            easy to miss, and "Drop" works from wherever the claw is. */}
        <p className="text-center text-xs leading-relaxed" style={{ color: "var(--color-ink-muted)", maxWidth: 300 }}>
          Slide the joystick to line the claw up over the glowing toy, then tap the big red button to drop.
        </p>
        <div
          ref={wrapRef}
          className="waqt-cap-fit flex w-full justify-center overflow-hidden"
          style={capH ? { height: capH } : undefined}
        >
          <ClawCaptcha
          target={targetToy}
          onVerify={() => {
            // Synthetic token so the server knows the interactive captcha was solved.
            // The server accepts this when TURNSTILE_SECRET_KEY is not configured.
            handleVerify("playcaptcha-verified");
          }}
          title="Grab the right toy to verify"
          assetBase="/toys/"
        />
        </div>
        <style>{`
          /* The widget is pinned at its native 380px stage — the measured
             wrapper applies zoom so small phones see the whole machine
             instead of a clipped corner of it. */
          .waqt-cap-fit .clawcap {
            width: 380px;
            flex: none;
          }

          /* ── Thumb-friendly controls — the stock joystick is small and the
             drop button doesn't read as THE button. Enlarge both and give the
             in-widget hint real contrast. ── */
          .waqt-captcha-wrap .cc-joy {
            min-width: 88px;
            min-height: 88px;
          }
          .waqt-captcha-wrap .cc-joy-base {
            width: 72px;
            height: 72px;
          }
          .waqt-captcha-wrap .cc-joy-ball {
            width: 40px;
            height: 40px;
          }
          .waqt-captcha-wrap .cc-action {
            min-height: 48px;
            min-width: 96px;
            font-size: 0.9375rem;
            font-weight: 700;
            letter-spacing: 0.02em;
          }
          .waqt-captcha-wrap .clawcap-hint {
            font-size: 0.8125rem;
            color: var(--color-ink-soft);
            margin-top: 10px;
          }
        `}</style>
      </div>
    );
  },
);
