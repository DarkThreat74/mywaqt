/* paper-motion — TS port of the paper-motion-kit (no dependencies, ~150 lines)
   crumple(el, commit, opts)   // crumple an element into a paper ball, then call commit()
   restore(el)                 // bring a crumpled element back (drop-in)
   envelope(node, force)       // toggle .open on a .pm-env root; CSS animates
   envelopeHtml(opts)          // envelope markup string
*/

type CrumpleOpts = { paper?: boolean; keep?: boolean; dir?: 1 | -1 };

let AC: AudioContext | null = null;
let out: GainNode | null = null;
let nb: AudioBuffer | null = null;

function actx(): AudioContext | null {
  try {
    if (!AC) {
      const C = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!C) return null;
      AC = new C();
      out = AC.createGain();
      out.gain.value = 0.8;
      out.connect(AC.destination);
    }
    if (AC.state === "suspended") void AC.resume();
  } catch { return null; }
  return AC;
}

function noise(c: AudioContext): AudioBuffer {
  if (nb) return nb;
  const n = Math.floor(c.sampleRate * 0.6), b = c.createBuffer(1, n, c.sampleRate), d = b.getChannelData(0);
  for (let i = 0; i < n; i++) d[i] = Math.random() * 2 - 1;
  nb = b;
  return b;
}

function envGain(c: AudioContext, t: number, peak: number, a: number, d: number): GainNode {
  const x = c.createGain();
  x.gain.setValueAtTime(0.0001, t);
  x.gain.exponentialRampToValueAtTime(peak, t + a);
  x.gain.exponentialRampToValueAtTime(0.0001, t + a + d);
  x.connect(out!);
  return x;
}

function nz(c: AudioContext, t: number, dur: number, type: BiquadFilterType, f0: number, f1: number, q: number, peak: number, a?: number) {
  const s = c.createBufferSource();
  s.buffer = noise(c);
  const f = c.createBiquadFilter();
  f.type = type;
  f.frequency.setValueAtTime(f0, t);
  if (f1) f.frequency.exponentialRampToValueAtTime(f1, t + dur);
  f.Q.value = q || 1;
  s.connect(f);
  f.connect(envGain(c, t, peak, a || 0.01, dur));
  s.start(t, Math.random() * 0.3);
  s.stop(t + dur + 0.05);
}

function tone(c: AudioContext, t: number, type: OscillatorType, f0: number, f1: number, dur: number, peak: number) {
  const o = c.createOscillator();
  o.type = type;
  o.frequency.setValueAtTime(f0, t);
  if (f1) o.frequency.exponentialRampToValueAtTime(f1, t + dur);
  o.connect(envGain(c, t, peak, 0.004, dur));
  o.start(t);
  o.stop(t + dur + 0.05);
}

const SND: Record<string, (c: AudioContext, t: number) => void> = {
  crumple(c, t) {
    const ts = [0, 0.035, 0.07, 0.115, 0.15, 0.2, 0.245, 0.29, 0.34, 0.4, 0.46, 0.53];
    for (let i = 0; i < ts.length; i++) {
      nz(c, t + ts[i] + Math.random() * 0.014, 0.045 + Math.random() * 0.045, "bandpass", 1300 + Math.random() * 4200, 0, 1 + Math.random() * 1.4, 0.16 * (1 - (i / ts.length) * 0.5), 0.004);
    }
    nz(c, t, 0.55, "highpass", 2600, 0, 0.7, 0.03, 0.22);
    tone(c, t + 0.72, "sine", 150, 56, 0.14, 0.1);
  },
  paper(c, t) { nz(c, t, 0.15, "highpass", 2500, 0, 0.6, 0.08, 0.02); },
  slide(c, t) { nz(c, t, 0.22, "bandpass", 900, 2600, 1.4, 0.07, 0.05); },
};

export function paperSound(kind: "crumple" | "paper" | "slide") {
  const c = actx();
  if (!c || !SND[kind]) return;
  try { SND[kind](c, c.currentTime + 0.005); } catch { /* audio is garnish */ }
}

function motionOff(): boolean {
  return document.body.classList.contains("calm") ||
    (typeof window !== "undefined" && window.matchMedia?.("(prefers-reduced-motion: reduce)").matches === true);
}

const BALL = '<div class="pm-cr-b2"><svg viewBox="0 0 48 48" width="46" height="46">' +
  '<path class="b0" d="M9 18 L16 8 L29 5 L40 12 L44 26 L38 39 L25 44 L11 40 L4 28 Z"/>' +
  '<path class="b1" d="M16 8 L29 5 L26 20 Z"/><path class="b2" d="M29 5 L40 12 L26 20 Z"/><path class="b3" d="M40 12 L44 26 L26 20 Z"/>' +
  '<path class="b1" d="M9 18 L16 8 L26 20 L14 30 Z"/><path class="b2" d="M44 26 L38 39 L26 20 Z"/><path class="b3" d="M4 28 L9 18 L14 30 Z"/>' +
  '<path class="b2" d="M14 30 L26 20 L25 44 L11 40 Z"/><path class="b1" d="M26 20 L38 39 L25 44 Z"/>' +
  '<path class="cl" d="M16 8 L26 20 M40 12 L26 20 M14 30 L26 20 M38 39 L26 20 M9 18 L14 30"/></svg></div>';

export function crumple(el: HTMLElement | null, commit?: () => void, opts: CrumpleOpts = {}) {
  commit = commit || (() => {});
  if (!el || motionOff() || el.getAttribute("data-pm-cr")) {
    if (!el || !el.getAttribute("data-pm-cr")) commit();
    return;
  }
  el.setAttribute("data-pm-cr", "1");
  const r = el.getBoundingClientRect();
  const w = r.width, h = r.height;
  if (w < 8 || h < 8) { el.removeAttribute("data-pm-cr"); commit(); return; }
  const cs = getComputedStyle(el);
  const cl = el.cloneNode(true) as HTMLElement;
  cl.querySelectorAll(".pm-del,button").forEach((k) => k.remove());
  cl.removeAttribute("id");
  cl.removeAttribute("data-act");
  (["padding", "fontSize", "lineHeight", "color", "textAlign", "fontFamily"] as const).forEach((k) => { cl.style[k] = cs[k]; });
  cl.style.cssText += ";margin:0;position:absolute;left:0;top:0;width:100%;height:100%;box-sizing:border-box;animation:none;transform:none;opacity:1;pointer-events:none;";
  const o = document.createElement("div");
  o.className = "pm-cr-o";
  o.setAttribute("aria-hidden", "true");
  o.style.cssText = `left:${r.left}px;top:${r.top}px;width:${w}px;height:${h}px;`;
  const D = 46, sx = D / w, sy = D / h;
  const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
  o.style.setProperty("--sx1", lerp(1, sx, 0.2).toFixed(3));
  o.style.setProperty("--sy1", lerp(1, sy, 0.2).toFixed(3));
  o.style.setProperty("--sx2", lerp(1, sx, 0.68).toFixed(3));
  o.style.setProperty("--sy2", lerp(1, sy, 0.68).toFixed(3));
  o.style.setProperty("--sx3", sx.toFixed(3));
  o.style.setProperty("--sy3", sy.toFixed(3));
  const tx = 80 + Math.random() * 40, hy = 62 + Math.random() * 30, fy = 34 + Math.random() * 26;
  const dir = opts.dir || (r.left + w / 2 > (window.innerWidth || 400) / 2 ? -1 : 1);
  o.style.setProperty("--tx", `${(tx * dir).toFixed(0)}px`);
  o.style.setProperty("--hy", `${hy.toFixed(0)}px`);
  o.style.setProperty("--fy", `${fy.toFixed(0)}px`);
  o.style.setProperty("--spin", `${(dir * (420 + Math.random() * 160)).toFixed(0)}deg`);
  const sh = document.createElement("div");
  sh.className = "pm-cr-sh" + (opts.paper === false ? " bare" : "");
  const inn = document.createElement("div");
  inn.className = "pm-cr-in";
  inn.appendChild(cl);
  sh.appendChild(inn);
  const f = document.createElement("i");
  f.className = "pm-cr-f";
  sh.appendChild(f);
  const ball = document.createElement("div");
  ball.className = "pm-cr-ball";
  ball.innerHTML = BALL;
  o.appendChild(sh);
  o.appendChild(ball);
  document.body.appendChild(o);
  el.style.visibility = "hidden";
  paperSound("crumple");
  setTimeout(() => { commit(); }, opts.keep ? 640 : 700);
  setTimeout(() => { if (o.parentNode) o.remove(); }, 1500);
}

export function restore(el: HTMLElement | null) {
  if (!el) return;
  el.removeAttribute("data-pm-cr");
  el.style.visibility = "";
  if (motionOff()) return;
  el.classList.remove("pm-fresh");
  void el.offsetWidth;
  el.classList.add("pm-fresh");
  setTimeout(() => { el.classList.remove("pm-fresh"); }, 700);
}

/* ---------- envelope ---------- */

function esc(s: string) {
  return String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]!));
}
const INK = "fill:none;stroke:#1F1D1A;stroke-width:1.5;stroke-linecap:round;stroke-linejoin:round";

export function envelopeHtml(o: { to?: string; body?: string[]; from?: string; open?: boolean } = {}): string {
  const body = (o.body || ["the day is long,", "save me a seat."]).map(esc).join("<br>");
  return '<div class="pm-env' + (o.open ? " open" : "") + '">' +
    '<div class="pm-back"></div>' +
    '<div class="pm-letter"><p class="pm-ld">' + esc(o.to || "dear friend,") + '</p><p class="pm-lb">' + body + '</p><p class="pm-ls">— ' + esc(o.from || "a friend") + '</p></div>' +
    '<div class="pm-front"></div>' +
    '<svg class="pm-lines" viewBox="0 0 280 190" width="280" height="190" aria-hidden="true" style="' + INK + '"><rect x=".75" y=".75" width="278.5" height="188.5" rx="3"/><path d="M1 189 L112 106 M279 189 L168 106"/></svg>' +
    '<svg class="pm-flap" viewBox="0 0 280 104" width="280" height="104" aria-hidden="true"><path d="M1 1 H279 L140 103 Z" fill="#F4F0E3" stroke="#1F1D1A" stroke-width="1.5" stroke-linejoin="round"/><circle cx="140" cy="84" r="9" fill="none" stroke="#1F1D1A" stroke-width="1.5"/><path d="M136 84 L139 87 L145 80" fill="none" stroke="#1F1D1A" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/></svg>' +
    '<button class="pm-hit" type="button" aria-expanded="' + (o.open ? "true" : "false") + '" aria-label="open or close the envelope"></button>' +
    "</div>";
}

export function envelope(el: HTMLElement | null, force?: boolean): boolean {
  if (!el) return false;
  const open = typeof force === "boolean" ? force : !el.classList.contains("open");
  if (open === el.classList.contains("open")) return open;
  el.classList.toggle("open", open);
  const hit = el.querySelector(".pm-hit");
  if (hit) hit.setAttribute("aria-expanded", open ? "true" : "false");
  if (!motionOff()) {
    paperSound("paper");
    setTimeout(() => paperSound("slide"), open ? 330 : 0);
  }
  return open;
}
