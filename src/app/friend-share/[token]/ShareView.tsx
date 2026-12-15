"use client";

import { useMemo, useState } from "react";
import { MapPin } from "lucide-react";
import PhotoLightbox from "@/components/photo-lightbox";
import { PolaroidLightbox } from "@/components/scrapbook";

type GalleryPhoto = { src: string; createdAt: string };
type Hangout = { id: string; title: string; startAt: string; placeName: string | null; placeAddress: string | null };
type Polaroid = {
  id: string; day: string; pic: number; caption: string; scribble: boolean; sticker: boolean;
  taggedFriends: { id: string; name: string }[]; imageUrl?: string;
};
type Tab = "profile" | "days" | "photos";

const MONTH_FMT = new Intl.DateTimeFormat("en-US", { month: "long", year: "numeric" });
const DAY_FMT = new Intl.DateTimeFormat("en-US", { weekday: "long", month: "long", day: "numeric" });
const TIME_FMT = new Intl.DateTimeFormat("en-US", { hour: "numeric", minute: "2-digit" });
const DATE_FMT = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", year: "numeric" });

function dayKey(iso: string) {
  const d = new Date(iso);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

export default function ShareView({
  name,
  groupLabel,
  metLabel,
  birthday,
  avatar,
  gallery,
  notes,
  hangouts,
  polaroids,
}: {
  name: string;
  groupLabel: string | null;
  metLabel: string | null;
  birthday: string | null;
  avatar: string | null;
  gallery: GalleryPhoto[];
  notes: string | null;
  hangouts: Hangout[];
  polaroids: Polaroid[];
}) {
  const [tab, setTab] = useState<Tab>("profile");
  const [lightbox, setLightbox] = useState<{ src: string; alt: string; date?: string } | null>(null);
  const [polOpen, setPolOpen] = useState<Polaroid | null>(null);
  const [month, setMonth] = useState(() => {
    const d = hangouts.length || polaroids.length ? new Date((hangouts[hangouts.length - 1]?.startAt ?? polaroids[0]?.day)!) : new Date();
    return new Date(d.getFullYear(), d.getMonth(), 1);
  });
  const [selDay, setSelDay] = useState<string | null>(null);

  // day → the things that happened with this person
  const byDay = useMemo(() => {
    const map = new Map<string, { hangouts: Hangout[]; polaroids: Polaroid[] }>();
    for (const h of hangouts) {
      const k = dayKey(h.startAt);
      (map.get(k) ?? map.set(k, { hangouts: [], polaroids: [] }).get(k)!).hangouts.push(h);
    }
    for (const p of polaroids) {
      (map.get(p.day) ?? map.set(p.day, { hangouts: [], polaroids: [] }).get(p.day)!).polaroids.push(p);
    }
    return map;
  }, [hangouts, polaroids]);

  const cells = useMemo(() => {
    const y = month.getFullYear(), m = month.getMonth();
    const first = new Date(y, m, 1).getDay();
    const days = new Date(y, m + 1, 0).getDate();
    const out: (string | null)[] = Array.from({ length: first }, () => null);
    for (let d = 1; d <= days; d++) out.push(`${y}-${String(m + 1).padStart(2, "0")}-${String(d).padStart(2, "0")}`);
    return out;
  }, [month]);

  const sel = selDay ? byDay.get(selDay) : null;
  const hasDays = byDay.size > 0;
  const showTabs = hasDays;

  const tabBtn = (t: Tab, label: string) => (
    <button
      key={t}
      type="button"
      onClick={() => setTab(t)}
      aria-pressed={tab === t}
      className="rounded-full px-3 py-1.5 text-xs font-semibold"
      style={tab === t
        ? { backgroundColor: "var(--color-ink)", color: "var(--color-paper)" }
        : { color: "var(--color-ink-muted)" }}
    >
      {label}
    </button>
  );

  return (
    <>
      {showTabs && (
        <div className="mb-5 flex justify-center gap-1 rounded-full border p-1" style={{ borderColor: "var(--color-paper-3)", backgroundColor: "var(--color-paper-2)" }}>
          {tabBtn("profile", "profile")}
          {tabBtn("days", "days together")}
          {tabBtn("photos", "photos")}
        </div>
      )}

      {tab === "profile" && (
        <>
          <div className="flex flex-col items-center text-center">
            {avatar ? (
              <button
                type="button"
                onClick={() => setLightbox({ src: avatar, alt: `${name}'s profile photo` })}
                aria-label={`View ${name}'s profile photo`}
                className="h-24 w-24 cursor-zoom-in overflow-hidden rounded-full border focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2"
                style={{ borderColor: "var(--color-paper-3)", backgroundColor: "var(--color-paper-2)", outlineColor: "var(--color-accent)" }}
              >
                {/* eslint-disable-next-line @next/next/no-img-element -- data URL from private profile */}
                <img src={avatar} alt="" className="h-full w-full object-cover" />
              </button>
            ) : (
              <div className="h-24 w-24 overflow-hidden rounded-full border" style={{ borderColor: "var(--color-paper-3)", backgroundColor: "var(--color-paper-2)" }}>
                <span className="flex h-full items-center justify-center text-3xl font-semibold text-[var(--color-accent)]">{name[0]?.toUpperCase()}</span>
              </div>
            )}
            <h1 className="mt-4 text-2xl font-semibold">{name}</h1>
            {groupLabel && <p className="mt-1 text-sm text-[var(--color-ink-muted)]">{groupLabel}</p>}
          </div>

          {metLabel && (
            <p className="mt-6 text-center text-sm text-[var(--color-ink-muted)]">
              Met through <span className="text-[var(--color-ink)]">{metLabel}</span>
            </p>
          )}

          {birthday && (
            <div className="mt-6 flex items-center justify-center gap-2 rounded-xl border px-4 py-3" style={{ borderColor: "var(--color-paper-3)", backgroundColor: "var(--color-paper-2)" }}>
              <span aria-hidden>🎂</span>
              <p className="text-sm" style={{ color: "var(--color-ink-muted)" }}>
                Birthday <span className="font-medium" style={{ color: "var(--color-ink)" }}>{birthday}</span>
              </p>
            </div>
          )}

          {notes && (
            <div className="mt-6 rounded-xl border p-4" style={{ borderColor: "var(--color-paper-3)", backgroundColor: "var(--color-paper-2)" }}>
              <b className="text-sm">Notes</b>
              <p className="mt-1.5 whitespace-pre-wrap text-sm leading-relaxed" style={{ color: "var(--color-ink-soft)" }}>{notes}</p>
            </div>
          )}

          {gallery.length > 0 && (
            <div className="mt-6">
              <b className="text-sm">Photos</b>
              <div className="mt-2 grid grid-cols-3 gap-2">
                {gallery.map((g, i) => (
                  <button
                    key={i}
                    type="button"
                    onClick={() => setLightbox({ src: g.src, alt: `${name}'s photo ${i + 1}`, date: DATE_FMT.format(new Date(g.createdAt)) })}
                    aria-label={`View ${name}'s photo ${i + 1}`}
                    className="aspect-square w-full cursor-zoom-in overflow-hidden rounded-xl border p-0 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2"
                    style={{ borderColor: "var(--color-paper-3)", outlineColor: "var(--color-accent)" }}
                  >
                    {/* eslint-disable-next-line @next/next/no-img-element -- data URLs from private profile */}
                    <img src={g.src} alt="" className="h-full w-full object-cover" />
                  </button>
                ))}
              </div>
            </div>
          )}
        </>
      )}

      {tab === "days" && (
        <div>
          <div className="flex items-center justify-between">
            <button type="button" onClick={() => setMonth((m) => new Date(m.getFullYear(), m.getMonth() - 1, 1))} aria-label="Previous month" className="rounded-full px-3 py-1.5 text-sm font-bold" style={{ color: "var(--color-ink-soft)" }}>‹</button>
            <b className="text-sm">{MONTH_FMT.format(month)}</b>
            <button type="button" onClick={() => setMonth((m) => new Date(m.getFullYear(), m.getMonth() + 1, 1))} aria-label="Next month" className="rounded-full px-3 py-1.5 text-sm font-bold" style={{ color: "var(--color-ink-soft)" }}>›</button>
          </div>
          <div className="mt-2 grid grid-cols-7 gap-1 text-center text-[10px] font-semibold uppercase tracking-wide" style={{ color: "var(--color-ink-muted)" }}>
            {["S", "M", "T", "W", "T", "F", "S"].map((d, i) => <span key={i}>{d}</span>)}
          </div>
          <div className="mt-1 grid grid-cols-7 gap-1">
            {cells.map((k, i) => {
              if (!k) return <span key={i} />;
              const day = byDay.get(k);
              const active = selDay === k;
              return (
                <button
                  key={k}
                  type="button"
                  onClick={() => setSelDay(active ? null : k)}
                  aria-pressed={active}
                  aria-label={`${DAY_FMT.format(new Date(k + "T12:00:00"))}${day ? ` — ${day.hangouts.length + day.polaroids.length} memories` : ""}`}
                  className="relative flex aspect-square flex-col items-center justify-center rounded-lg text-xs"
                  style={{
                    color: day ? "var(--color-ink)" : "var(--color-ink-muted)",
                    backgroundColor: active ? "var(--color-ink)" : day ? "var(--color-paper-2)" : "transparent",
                    ...(active ? { color: "var(--color-paper)" } : {}),
                  }}
                >
                  {Number(k.slice(8))}
                  {day && (
                    <span className="mt-0.5 flex gap-0.5">
                      {day.hangouts.length > 0 && <i className="h-1 w-1 rounded-full" style={{ backgroundColor: active ? "var(--color-paper)" : "var(--color-accent)" }} />}
                      {day.polaroids.length > 0 && <i className="h-1 w-1 rounded-full" style={{ backgroundColor: active ? "var(--color-paper)" : "var(--color-warmth)" }} />}
                    </span>
                  )}
                </button>
              );
            })}
          </div>

          {selDay && (
            <div className="mt-4 border-t pt-4" style={{ borderColor: "var(--color-paper-3)" }}>
              <b className="text-sm">{DAY_FMT.format(new Date(selDay + "T12:00:00"))}</b>
              {!sel || (sel.hangouts.length === 0 && sel.polaroids.length === 0) ? (
                <p className="mt-2 text-xs" style={{ color: "var(--color-ink-muted)" }}>Nothing tagged this day.</p>
              ) : (
                <>
                  {sel.hangouts.map((h) => (
                    <div key={h.id} className="mt-2 rounded-xl border p-3" style={{ borderColor: "var(--color-paper-3)", backgroundColor: "var(--color-paper-2)" }}>
                      <div className="flex items-baseline justify-between gap-2">
                        <b className="text-sm">{h.title}</b>
                        <span className="shrink-0 text-[11px]" style={{ color: "var(--color-ink-muted)" }}>{TIME_FMT.format(new Date(h.startAt))}</span>
                      </div>
                      {h.placeName && (
                        <p className="mt-1 flex items-center gap-1 text-xs" style={{ color: "var(--color-ink-muted)" }}>
                          <MapPin className="h-3 w-3" /> {h.placeName}{h.placeAddress ? ` · ${h.placeAddress}` : ""}
                        </p>
                      )}
                    </div>
                  ))}
                  {sel.polaroids.length > 0 && (
                    <div className="mt-3 flex flex-wrap gap-2">
                      {sel.polaroids.map((p) => (
                        <button key={p.id} type="button" onClick={() => setPolOpen(p)} aria-label={`Open polaroid ${p.caption || "from this day"}`} className="sk-polaroid-card sk-polaroid-small text-left" style={{ width: 120 }}>
                          <div className="sk-polaroid-photo" style={{ aspectRatio: "1" }}>
                            {p.imageUrl
                              // eslint-disable-next-line @next/next/no-img-element -- public share photo
                              ? <img src={p.imageUrl} alt="" className="h-full w-full object-cover" />
                              : <span className="flex h-full items-center justify-center text-[10px]" style={{ color: "var(--color-ink-muted)" }}>polaroid</span>}
                          </div>
                          <p>{p.caption || "today"}</p>
                        </button>
                      ))}
                    </div>
                  )}
                </>
              )}
            </div>
          )}
        </div>
      )}

      {tab === "photos" && (
        <div className="grid grid-cols-3 gap-2">
          {avatar && (
            <button type="button" onClick={() => setLightbox({ src: avatar, alt: `${name}'s profile photo` })} className="aspect-square overflow-hidden rounded-xl border p-0" style={{ borderColor: "var(--color-paper-3)" }} aria-label="Profile photo">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={avatar} alt="" className="h-full w-full object-cover" />
            </button>
          )}
          {gallery.map((g, i) => (
            <button key={i} type="button" onClick={() => setLightbox({ src: g.src, alt: `${name}'s photo ${i + 1}`, date: DATE_FMT.format(new Date(g.createdAt)) })} className="aspect-square overflow-hidden rounded-xl border p-0" style={{ borderColor: "var(--color-paper-3)" }} aria-label={`Photo ${i + 1}`}>
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={g.src} alt="" className="h-full w-full object-cover" />
            </button>
          ))}
          {polaroids.filter((p) => p.imageUrl).map((p) => (
            <button key={p.id} type="button" onClick={() => setPolOpen(p)} className="aspect-square overflow-hidden rounded-xl border p-0" style={{ borderColor: "var(--color-paper-3)" }} aria-label={`Polaroid ${p.caption || p.day}`}>
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={p.imageUrl} alt="" className="h-full w-full object-cover" />
            </button>
          ))}
          {gallery.length === 0 && !avatar && polaroids.every((p) => !p.imageUrl) && (
            <p className="col-span-3 py-4 text-center text-xs" style={{ color: "var(--color-ink-muted)" }}>No photos shared yet.</p>
          )}
        </div>
      )}

      {lightbox && (
        <PhotoLightbox src={lightbox.src} alt={lightbox.alt} dateLabel={lightbox.date} onClose={() => setLightbox(null)} saveLabel="Save photo" />
      )}
      {polOpen && (
        <PolaroidLightbox
          item={{ id: polOpen.id, kind: "polaroid", createdAt: polOpen.day, pic: polOpen.pic, caption: polOpen.caption, scribble: polOpen.scribble, sticker: polOpen.sticker, imageUrl: polOpen.imageUrl, taggedFriends: polOpen.taggedFriends }}
          onClose={() => setPolOpen(null)}
        />
      )}
    </>
  );
}
