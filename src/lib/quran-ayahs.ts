// Shared "s:a" → āyah text map for ambient UI (floating chip, dock pill).
// Never parse the 2MB quran.json just to show a few words:
//  1. ref-v3 in the quran-tester engine bucket — sha256-verified, already
//     local the moment the engine is installed, works offline, zero new bytes.
//  2. /data/quran.json as fallback — once fetched online it's stashed in its
//     own bucket so later offline sessions resolve without the network.
// Failure resolves to an empty map — snippets are decoration, never an error.

const ENGINE_CACHE = "quran-tester-engine-v2";
const QURAN_CACHE = "waqt-quran-data-v1";

let p: Promise<Map<string, string>> | null = null;
export function loadAyahText(): Promise<Map<string, string>> {
  p ??= (async () => {
    const m = new Map<string, string>();
    try {
      const hit = await caches
        .open(ENGINE_CACHE)
        .then((c) => c.match(`${self.location.origin}/qt/model/${encodeURIComponent("reference/ref-v3.json")}`));
      if (hit) {
        const asset = (await hit.json()) as { ayahs?: { s: number; a: number; w: string[] }[] };
        for (const ay of asset.ayahs ?? []) m.set(`${ay.s}:${ay.a}`, ay.w.join(" "));
        if (m.size) return m;
      }
    } catch {}
    try {
      const cached = await caches.open(QURAN_CACHE).then((c) => c.match("/data/quran.json"));
      const r = cached ?? (await fetch("/data/quran.json"));
      if (!cached) {
        const clone = r.clone();
        void caches.open(QURAN_CACHE).then((c) => c.put("/data/quran.json", clone)).catch(() => {});
      }
      const surs = (await r.json()) as { s: number; verses: [number, string, string][] }[];
      for (const su of surs) for (const v of su.verses) m.set(`${su.s}:${v[0]}`, v[1]);
    } catch {}
    return m;
  })();
  return p;
}
