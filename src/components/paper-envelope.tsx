"use client";

import { useEffect, useRef } from "react";
import { envelope, envelopeHtml } from "@/lib/paper-motion";

/**
 * The paper-motion envelope as a React component. Renders the kit's markup
 * once, then delegates taps to envelope(). `autoOpen` flips it open shortly
 * after mount — the "sealed letter arriving" beat.
 */
export default function PaperEnvelope({
  to,
  body,
  from,
  autoOpen = false,
}: {
  to: string;
  body: string[];
  from: string;
  autoOpen?: boolean;
}) {
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (ref.current) ref.current.innerHTML = envelopeHtml({ to, body, from });
  }, [to, body, from]);

  useEffect(() => {
    if (!autoOpen || !ref.current) return;
    const el = ref.current.querySelector<HTMLElement>(".pm-env");
    const t = setTimeout(() => envelope(el, true), 450);
    return () => clearTimeout(t);
  }, [autoOpen]);

  return (
    <div
      ref={ref}
      onClick={(e) => {
        const hit = (e.target as HTMLElement).closest?.(".pm-hit");
        if (hit) envelope(ref.current?.querySelector<HTMLElement>(".pm-env") ?? null);
      }}
    />
  );
}
