"use client";

import { useEffect } from "react";
import { useUISFX } from "@/components/uisfx-provider";

type FxKind = "ink" | "hl" | "tick" | "paper" | "slide" | "stamp" | "crunch";

const NS = "http://www.w3.org/2000/svg";
const GROUP_SELECTOR = ".sk-segment, [role='tablist'], nav.app-chrome";
const ACTIVE_SELECTOR = "[aria-current], [aria-current='page'], [aria-pressed='true'], [aria-selected='true']";

function reducedOrCalm(): boolean {
  const root = document.documentElement;
  return root.getAttribute("data-calm") === "on" || window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

function sketchbookActive(): boolean {
  const root = document.documentElement;
  return root.getAttribute("data-skin") === "sketchbook" && root.getAttribute("data-drawn") === "on" && !reducedOrCalm();
}

function kindFor(el: HTMLElement): FxKind | null {
  if (el.matches("[data-act*='del'], [aria-label*='delete' i], [aria-label*='remove' i]")) return "crunch";
  if (el.matches("[role='checkbox'], input[type='checkbox'], [aria-pressed]")) return "tick";
  if (el.matches(".sk-primary, .sk-fab, button[type='submit']")) return "ink";
  if (el.matches(".sk-topchip, .sk-stamp, .sk-mxn")) return "stamp";
  if (el.matches(".sk-segment > *, [role='tab'], .sk-chip, .sk-topbar .sk-topchip")) {
    return el.closest(GROUP_SELECTOR)?.querySelectorAll(ACTIVE_SELECTOR).length ? "slide" : "hl";
  }
  if (el.matches("button")) return "hl";
  if (el.matches("a")) return "paper";
  return null;
}

function playCue(kind: FxKind, play: ReturnType<typeof useUISFX>["play"]) {
  const cue = {
    ink: "send",
    hl: "select",
    tick: "check",
    paper: "open",
    slide: "swipe",
    stamp: "badge",
    crunch: "delete",
  } as const;
  play(cue[kind]);
}

function rnd(a: number, b: number) {
  return a + Math.random() * (b - a);
}

function smooth(points: number[][]): string {
  let d = `M${points[0][0].toFixed(1)} ${points[0][1].toFixed(1)}`;
  for (let i = 1; i < points.length - 1; i++) {
    const mx = (points[i][0] + points[i + 1][0]) / 2;
    const my = (points[i][1] + points[i + 1][1]) / 2;
    d += ` Q${points[i][0].toFixed(1)} ${points[i][1].toFixed(1)} ${mx.toFixed(1)} ${my.toFixed(1)}`;
  }
  const last = points[points.length - 1];
  return `${d} L${last[0].toFixed(1)} ${last[1].toFixed(1)}`;
}

function circlePath(w: number, h: number): string {
  const cx = w / 2;
  const cy = h / 2;
  const rx = w / 2 - 3;
  const ry = h / 2 - 3;
  const start = rnd(-2.2, -1.2);
  const points: number[][] = [];
  for (let i = 0; i <= 17; i++) {
    const t = i / 17;
    const a = start + t * 6.9;
    const k = 1 + t * 0.07 + rnd(-0.03, 0.03);
    points.push([cx + rx * k * Math.cos(a), cy + ry * k * Math.sin(a)]);
  }
  return smooth(points);
}

function underPath(w: number, h: number): string {
  const n = Math.max(4, Math.round(w / 26));
  const points: number[][] = [];
  for (let i = 0; i <= n; i++) {
    points.push([4 + ((w - 8) * i) / n, h - 3 + rnd(-2.2, 2.2) - (i / n) * 1.5]);
  }
  return smooth(points);
}

function hatchPath(w: number, h: number): string {
  const n = Math.max(5, Math.round(w / 15));
  const points: number[][] = [];
  for (let i = 0; i <= n; i++) {
    const x = 6 + ((w - 12) * i) / n;
    points.push([x + rnd(-2, 2), (i % 2 ? h - 7 : 7) + rnd(-2, 2)]);
  }
  return `M${points[0][0].toFixed(1)} ${points[0][1].toFixed(1)}${points
    .slice(1)
    .map((point) => ` L${point[0].toFixed(1)} ${point[1].toFixed(1)}`)
    .join("")}`;
}

function crossPath(w: number, h: number): string {
  return `M4 ${(h * 0.25).toFixed(1)} L${(w - 4).toFixed(1)} ${(h * 0.62).toFixed(1)} L6 ${(h * 0.5).toFixed(1)} L${(w - 6).toFixed(1)} ${(h * 0.85).toFixed(1)}`;
}

function drawPen(el: HTMLElement, kind: FxKind) {
  const map: Partial<Record<FxKind, [string, (w: number, h: number) => string]>> = {
    ink: ["hatch", hatchPath],
    tick: ["", circlePath],
    hl: ["under", underPath],
    paper: ["under", underPath],
    crunch: ["", crossPath],
  };
  const item = map[kind];
  if (!item || !sketchbookActive()) return;

  const width = el.offsetWidth + 8;
  const height = el.offsetHeight + 8;
  if (width < 14 || height < 10) return;

  const madePosition = getComputedStyle(el).position === "static";
  if (madePosition) el.style.position = "relative";
  el.querySelector(":scope > .pen")?.remove();

  const svg = document.createElementNS(NS, "svg");
  const rgb = (getComputedStyle(el).backgroundColor.match(/[\d.]+/g) || ["255", "255", "255"]).map(Number);
  const dark = rgb.length < 4 || rgb[3] > 0.3 ? (0.299 * rgb[0] + 0.587 * rgb[1] + 0.114 * rgb[2]) < 110 : false;
  svg.setAttribute("class", `pen ${item[0]}${dark ? " light" : ""}`);
  svg.setAttribute("viewBox", `0 0 ${width} ${height}`);
  svg.setAttribute("aria-hidden", "true");

  const path = document.createElementNS(NS, "path");
  path.setAttribute("d", item[1](width, height));
  path.setAttribute("pathLength", "1");
  svg.appendChild(path);
  el.appendChild(svg);

  window.setTimeout(() => {
    svg.remove();
    if (madePosition) el.style.position = "";
  }, 1200);
}

function slide(group: Element, oldActive: Element | null) {
  window.setTimeout(() => {
    if (!sketchbookActive() || !group.isConnected) return;
    const next = group.querySelector(ACTIVE_SELECTOR);
    if (!next || next === oldActive) return;
    const oldRect = oldActive?.getBoundingClientRect();
    const nextRect = next.getBoundingClientRect();
    if (!oldRect || Math.abs(nextRect.left - oldRect.left) < 2) return;

    const target = next as HTMLElement;
    target.style.setProperty("--dx", `${oldRect.left - nextRect.left}px`);
    target.style.setProperty("--sx", (oldRect.width / Math.max(1, nextRect.width)).toFixed(3));
    target.classList.remove("fx-slide");
    void target.offsetWidth;
    target.classList.add("fx-slide");
    window.setTimeout(() => target.classList.remove("fx-slide"), 600);
  }, 90);
}

export default function SketchbookFx() {
  const { play } = useUISFX();

  useEffect(() => {
    const onClick = (event: MouseEvent) => {
      if (!sketchbookActive()) return;
      const target = event.target instanceof Element ? event.target.closest("button,a,[role='checkbox'],input[type='checkbox']") : null;
      if (!(target instanceof HTMLElement) || !target.closest("[data-app-root]")) return;
      const kind = kindFor(target);
      if (!kind) return;

      playCue(kind, play);
      if (kind === "slide") {
        const group = target.closest(GROUP_SELECTOR);
        slide(group || target, group?.querySelector(ACTIVE_SELECTOR) || null);
        return;
      }

      const rect = target.getBoundingClientRect();
      const keyboard = event.detail === 0 || !event.clientX;
      target.style.setProperty("--fx", `${keyboard ? 50 : Math.round(((event.clientX - rect.left) / Math.max(1, rect.width)) * 100)}%`);
      target.style.setProperty("--fy", `${keyboard ? 50 : Math.round(((event.clientY - rect.top) / Math.max(1, rect.height)) * 100)}%`);
      target.classList.remove(`fx-${kind}`);
      void target.offsetWidth;
      target.classList.add(`fx-${kind}`);
      drawPen(target, kind);
      window.setTimeout(() => target.classList.remove(`fx-${kind}`), 800);
    };

    document.addEventListener("click", onClick, true);
    return () => document.removeEventListener("click", onClick, true);
  }, [play]);

  return null;
}
