"use client";

import { useEffect, useState } from "react";

export const DOODLE_NAMES = [
  "barbell", "book", "cable", "camera", "chat", "clip", "coins", "cup",
  "dumbbell", "eyeoff", "flame", "gaspump", "heart", "kettlebell", "lantern",
  "leaf", "moon", "mosque", "orbit", "pencil", "pullup", "pulse", "receipt",
  "scale", "scissors", "shoe", "sparkle", "sprout", "stopwatch", "tag",
  "tape", "trophy", "wallet",
] as const;

export type DoodleName = (typeof DOODLE_NAMES)[number];
export type SketchBodySide = "front" | "back";

const svgCache = new Map<string, Promise<string>>();

function sourceFor(path: string): Promise<string> {
  let cached = svgCache.get(path);
  if (!cached) {
    cached = fetch(path)
      .then((r) => (r.ok ? r.text() : ""))
      .catch(() => "");
    svgCache.set(path, cached);
  }
  return cached;
}

function sanitizeSketchSvg(source: string): string {
  return source
    .replace(/<script[\s\S]*?<\/script>/gi, "")
    .replace(/\son[a-z]+="[^"]*"/gi, "")
    .replace(/\swidth="[^"]*"/i, "")
    .replace(/\sheight="[^"]*"/i, "")
    .replaceAll("#1F1D1A", "currentColor")
    .replaceAll("#F4C4CC", "var(--color-highlight)")
    .replaceAll("#E49AA5", "color-mix(in srgb, var(--color-highlight) 78%, var(--color-ink))");
}

function InlineSketchSvg({ path, className }: { path: string; className?: string }) {
  const [html, setHtml] = useState("");
  useEffect(() => {
    let active = true;
    sourceFor(path).then((source) => {
      if (active) setHtml(sanitizeSketchSvg(source));
    });
    return () => { active = false; };
  }, [path]);
  return (
    <span
      aria-hidden="true"
      className={`sketch-svg ${className ?? ""}`}
      dangerouslySetInnerHTML={{ __html: html }}
    />
  );
}

export function SketchDoodle({ name, className }: { name: DoodleName; className?: string }) {
  return <InlineSketchSvg path={`/assets/sketchbook/doodles/${name}.svg`} className={className} />;
}

export function SketchBody({ side, className }: { side: SketchBodySide; className?: string }) {
  return <InlineSketchSvg path={`/assets/sketchbook/body/body-${side}.svg`} className={className} />;
}
