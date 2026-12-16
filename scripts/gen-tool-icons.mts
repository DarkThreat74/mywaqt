// Generates per-tool PWA icons from the doodles in src/lib/tools/registry.ts.
// Run: pnpm exec tsx scripts/gen-tool-icons.mts
import sharp from "sharp";
import { mkdirSync } from "node:fs";
import { TOOLS } from "../src/lib/tools/registry";

const PAPER = "#f6f1e6";
const PAPER3 = "#e4dbc8";
const INK = "#332f2a";
const ACCENT = "#146b70";

function svg(doodle: string[], maskable: boolean, size: number): string {
  // maskable: glyph pulled inward so the OS circle-crop never clips it
  const inner = maskable ? size * 0.52 : size * 0.64;
  const paths = doodle
    .map((d) => `<path d="${d}" fill="none" stroke="${ACCENT}" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/>`)
    .join("");
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 ${size} ${size}">
    <rect width="${size}" height="${size}" rx="${maskable ? 0 : size * 0.18}" fill="${PAPER}"/>
    <rect x="${size * 0.045}" y="${size * 0.045}" width="${size * 0.91}" height="${size * 0.91}" rx="${size * 0.14}" fill="none" stroke="${PAPER3}" stroke-width="${size * 0.012}" stroke-dasharray="${size * 0.05} ${size * 0.03}"/>
    <g transform="translate(${(size - inner) / 2} ${(size - inner) / 2}) scale(${inner / 24})">${paths}</g>
  </svg>`;
}

for (const tool of TOOLS) {
  const dir = `public/tools/${tool.slug}`;
  mkdirSync(dir, { recursive: true });
  for (const size of [192, 512]) {
    await sharp(Buffer.from(svg(tool.doodle, false, size))).png().toFile(`${dir}/icon-${size}.png`);
    await sharp(Buffer.from(svg(tool.doodle, true, size))).png().toFile(`${dir}/icon-maskable-${size}.png`);
  }
  console.log(`${tool.slug}: 4 icons`);
}
console.log(`done — ${INK} ink on ${PAPER} paper`);
