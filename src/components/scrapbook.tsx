"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { Copy, Download, ImagePlus, Plus, X } from "lucide-react";
import { compressImage } from "@/lib/image";

export type ScrapbookItem =
  | { id: string; kind: "note"; createdAt: string; text: string; color: number; paper: number; shape: number }
  | { id: string; kind: "polaroid"; createdAt: string; pic: number; caption: string; scribble: boolean; sticker: boolean; imageUrl?: string; imageData?: string; imageMime?: string; taggedFriends?: { id: string; name: string }[] }
  | { id: string; kind: "postcard"; createdAt: string; to: string; text: string; flipped: boolean };

const NOTE_COLORS = [
  ["butter", "#F3DE8A"],
  ["pink", "#F4C4CC"],
  ["mint", "#BFDCC5"],
  ["sky", "#C6D8E8"],
  ["paper", "#F7F2E5"],
] as const;

const PAPERS = [
  ["none", "none", "auto", "0 0"],
  ["lines", "repeating-linear-gradient(to bottom,transparent 0,transparent 27px,rgba(31,29,26,.22) 27px,rgba(31,29,26,.22) 28px)", "auto", "0 14px"],
  ["grid", "linear-gradient(rgba(31,29,26,.22) 1px,transparent 1px),linear-gradient(90deg,rgba(31,29,26,.22) 1px,transparent 1px)", "22px 22px", "0 0"],
  ["dots", "radial-gradient(rgba(31,29,26,.4) 1px,transparent 1.4px)", "22px 22px", "0 0"],
] as const;

const SHAPES = [
  ["sticky", 252, 252],
  ["page", 252, 300],
  ["card", 300, 196],
] as const;

const PIC_PATHS = [
  [
    '<circle cx="148" cy="52" r="16"/>',
    '<path d="M0 146 C36 112 76 110 116 138 C140 118 172 116 200 134"/>',
    '<path d="M0 170 C44 148 90 152 130 168 C156 158 180 160 200 168"/>',
    '<path d="M36 54 q6 -8 12 0 q6 -8 12 0 M70 36 q5 -6 10 0 q5 -6 10 0"/>',
    '<path d="M22 150 V132 M22 138 L16 132 M22 142 L28 136"/>',
  ],
  [
    '<path d="M44 150 L100 82 L156 150 Z"/>',
    '<path d="M86 150 L100 118 L114 150"/>',
    '<path d="M14 150 H186"/>',
    '<path d="M148 40 A16 16 0 1 0 160 62 A12 12 0 0 1 148 40 Z"/>',
    '<path d="M40 40 v8 M36 44 h8 M80 26 v6 M77 29 h6 M174 98 v6 M171 101 h6"/>',
  ],
  [
    '<path d="M62 152 V124 A38 38 0 0 1 138 124 V152"/>',
    '<path d="M100 86 V70 M96 74 H104"/>',
    '<path d="M90 152 V138 A10 10 0 0 1 110 138 V152"/>',
    '<path d="M28 152 V96 M44 152 V96 M28 96 L36 80 L44 96"/>',
    '<path d="M156 152 V96 M172 152 V96 M156 96 L164 80 L172 96"/>',
    '<path d="M12 152 H188"/>',
  ],
];

function id() {
  return typeof crypto !== "undefined" && crypto.randomUUID
    ? crypto.randomUUID()
    : `scrap-${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

function Pic({ pic, scribble, sticker, src }: { pic: number; scribble: boolean; sticker: boolean; src?: string }) {
  if (src) {
    return (
      <span className="relative block h-full w-full">
        {/* eslint-disable-next-line @next/next/no-img-element -- owner-only uploaded scrapbook image */}
        <img src={src} alt="" className="h-full w-full object-cover" />
        {sticker && (
          <svg viewBox="0 0 200 200" aria-hidden="true" className="absolute inset-0 h-full w-full">
            <path d="M158 24 L161.6 32 L170 33 L163.8 38.6 L165.6 47 L158 42.8 L150.4 47 L152.2 38.6 L146 33 L154.4 32 Z" fill="#F4C4CC" stroke="#1F1D1A" strokeWidth="1.5" />
          </svg>
        )}
      </span>
    );
  }
  return (
    <svg viewBox="0 0 200 200" aria-hidden="true" className="sk-scrap-pic">
      <g dangerouslySetInnerHTML={{ __html: PIC_PATHS[pic % PIC_PATHS.length].join("") }} />
      <path
        d="M24 178 C56 164 84 188 118 172 S168 166 184 176"
        pathLength={1}
        style={{ strokeDasharray: 1, strokeDashoffset: scribble ? 0 : 1, transition: "stroke-dashoffset .5s cubic-bezier(.4,0,.2,1)" }}
      />
      <path
        d="M158 24 L161.6 32 L170 33 L163.8 38.6 L165.6 47 L158 42.8 L150.4 47 L152.2 38.6 L146 33 L154.4 32 Z"
        fill="#F4C4CC"
        style={{ opacity: sticker ? 1 : 0, transform: `scale(${sticker ? 1 : 0.6})`, transformOrigin: "158px 36px", transition: "opacity .16s ease-out,transform .2s cubic-bezier(.2,.7,.2,1)" }}
      />
    </svg>
  );
}

function Chip({ pressed, onClick, children, label, disabled }: { pressed: boolean; onClick: () => void; children: ReactNode; label?: string; disabled?: boolean }) {
  return (
    <button type="button" onClick={onClick} aria-pressed={pressed} aria-label={label} disabled={disabled} className="sk-mini-chip">
      {children}
    </button>
  );
}

export function ScrapbookStudio({
  kind,
  dateLabel,
  onClose,
  onSave,
}: {
  kind: ScrapbookItem["kind"];
  dateLabel: string;
  onClose: () => void;
  onSave: (item: ScrapbookItem) => void;
}) {
  const dialogRef = useRef<HTMLDivElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const [note, setNote] = useState({ text: "small note for today", color: 0, paper: 1, shape: 0 });
  const [pol, setPol] = useState<{ pic: number; caption: string; scribble: boolean; sticker: boolean; tagged: { id: string; name: string }[] }>({ pic: 0, caption: "", scribble: false, sticker: false, tagged: [] });
  const [friendOpts, setFriendOpts] = useState<{ id: string; name: string }[] | null>(null);
  const [photo, setPhoto] = useState<{ data: string; mime: string; dataUrl: string } | null>(null);
  const [photoBusy, setPhotoBusy] = useState(false);
  const [postcard, setPostcard] = useState({ to: "", text: "", flipped: false });

  useEffect(() => {
    const first = dialogRef.current?.querySelector<HTMLElement>("textarea, input, button");
    first?.focus();
    if (kind === "polaroid") {
      fetch("/api/friends", { cache: "no-store" })
        .then((r) => (r.ok ? r.json() : null))
        .then((d) => {
          const list = Array.isArray(d?.friends) ? d.friends : Array.isArray(d) ? d : [];
          setFriendOpts(list.filter((f: { id?: unknown; name?: unknown }) => typeof f?.id === "string" && typeof f?.name === "string").map((f: { id: string; name: string }) => ({ id: f.id, name: f.name })));
        })
        .catch(() => setFriendOpts([]));
    }
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [onClose, kind]);

  const save = () => {
    if (kind === "note" && !note.text.trim()) return;
    if (kind === "postcard" && !postcard.text.trim()) return;
    onSave(
      kind === "note"
        ? { id: id(), kind, createdAt: new Date().toISOString(), ...note, text: note.text.trim() }
        : kind === "polaroid"
          ? {
              id: id(), kind, createdAt: new Date().toISOString(), pic: pol.pic, caption: pol.caption.trim(), scribble: pol.scribble, sticker: pol.sticker,
              ...(photo ? { imageUrl: photo.dataUrl, imageData: photo.data, imageMime: photo.mime } : {}),
              ...(pol.tagged.length ? { taggedFriends: pol.tagged } : {}),
            }
          : { id: id(), kind, createdAt: new Date().toISOString(), ...postcard, to: postcard.to.trim(), text: postcard.text.trim() },
    );
  };

  const paper = PAPERS[note.paper];
  const shape = SHAPES[note.shape];
  const sticky = note.shape === 0;

  return (
    <div className="fixed inset-0 z-[70] flex items-end justify-center bg-black/40 p-0 sm:items-center sm:p-5" role="presentation" onClick={onClose}>
      <div ref={dialogRef} role="dialog" aria-modal="true" aria-label={kind === "note" ? "A note" : kind === "polaroid" ? "A polaroid" : "A postcard"} className="sk-scrap-studio" onClick={(e) => e.stopPropagation()}>
        <header className="sk-scrap-head">
          <button type="button" onClick={onClose} aria-label="Back" className="sk-scrap-x"><X className="h-5 w-5" /></button>
          <h2>{kind === "note" ? "a note" : kind === "polaroid" ? "a polaroid" : "a postcard"}</h2>
          <span className="sk-scrap-pill">for: {dateLabel}</span>
        </header>

        {kind === "note" && (
          <>
            <div className="sk-scrap-stage">
              <div className="sk-scrap-sheet">
                <div
                  className="sk-scrap-paper"
                  style={{
                    width: `min(${shape[1]}px, 100%)`,
                    height: shape[2],
                    backgroundColor: NOTE_COLORS[note.color][1],
                    backgroundImage: paper[1],
                    backgroundSize: paper[2],
                    backgroundPosition: paper[3],
                    clipPath: sticky ? "polygon(0 0,100% 0,100% calc(100% - 26px),calc(100% - 26px) 100%,0 100%)" : "none",
                  }}
                >
                  <textarea value={note.text} onChange={(e) => setNote((n) => ({ ...n, text: e.target.value }))} aria-label="Note text" spellCheck={false} />
                  {sticky && <svg className="sk-scrap-fold" viewBox="0 0 26 26" aria-hidden="true"><path d="M0 26 L26 0 L0 0 Z" /></svg>}
                </div>
              </div>
            </div>
            <div className="sk-scrap-row"><b>color</b>{NOTE_COLORS.map((c, i) => <button key={c[0]} type="button" className="sk-dot" aria-pressed={note.color === i} aria-label={`${c[0]} paper`} style={{ background: c[1] }} onClick={() => setNote((n) => ({ ...n, color: i }))} />)}</div>
            <div className="sk-scrap-row"><b>paper</b>{PAPERS.map((p, i) => <Chip key={p[0]} pressed={note.paper === i} onClick={() => setNote((n) => ({ ...n, paper: i }))}>{p[0]}</Chip>)}</div>
            <div className="sk-scrap-row"><b>shape</b>{SHAPES.map((s, i) => <Chip key={s[0]} pressed={note.shape === i} onClick={() => setNote((n) => ({ ...n, shape: i }))}>{s[0]}</Chip>)}</div>
          </>
        )}

        {kind === "polaroid" && (
          <>
            <input
              ref={fileRef}
              type="file"
              accept="image/*"
              className="hidden"
              onChange={async (e) => {
                const file = e.target.files?.[0];
                e.target.value = "";
                if (!file) return;
                setPhotoBusy(true);
                try { setPhoto(await compressImage(file, 900, 0.78)); }
                catch { /* undecodable image — leave the drawn polaroid */ }
                finally { setPhotoBusy(false); }
              }}
            />
            <div className="sk-scrap-stage sk-scrap-stage-pol">
              <button type="button" className="sk-polaroid-card text-left" onClick={() => fileRef.current?.click()} aria-label="Upload a photo for this polaroid">
                <div className="sk-polaroid-photo"><Pic pic={pol.pic} scribble={pol.scribble} sticker={pol.sticker} src={photo?.dataUrl} /></div>
                <input value={pol.caption} onClick={(e) => e.stopPropagation()} onChange={(e) => setPol((p) => ({ ...p, caption: e.target.value }))} aria-label="Caption" placeholder="caption" />
              </button>
              <p className="sk-scrap-hint">tap the picture to upload, or keep one of the little drawings</p>
            </div>
            <div className="sk-scrap-tools">
              <Chip pressed={false} disabled={photoBusy} onClick={() => { setPhoto(null); setPol((p) => ({ ...p, pic: (p.pic + 1) % PIC_PATHS.length })); }}>swap</Chip>
              <Chip pressed={pol.scribble} disabled={!!photo} onClick={() => setPol((p) => ({ ...p, scribble: !p.scribble }))}>draw</Chip>
              <Chip pressed={false} disabled={photoBusy} onClick={() => fileRef.current?.click()}>{photoBusy ? "uploading…" : <span className="inline-flex items-center gap-1"><ImagePlus className="h-3.5 w-3.5" /> upload</span>}</Chip>
              <Chip pressed={pol.sticker} onClick={() => setPol((p) => ({ ...p, sticker: !p.sticker }))}>sticker</Chip>
              <Chip pressed={false} disabled={photoBusy} onClick={() => { setPhoto(null); setPol({ pic: 0, caption: "", scribble: false, sticker: false, tagged: [] }); }}>undo</Chip>
            </div>
            {friendOpts && friendOpts.length > 0 && (
              <div className="sk-scrap-row"><b>with</b>{friendOpts.map((f) => <Chip key={f.id} pressed={pol.tagged.some((t) => t.id === f.id)} onClick={() => setPol((p) => ({ ...p, tagged: p.tagged.some((t) => t.id === f.id) ? p.tagged.filter((t) => t.id !== f.id) : [...p.tagged, f] }))}>{f.name.split(" ")[0]}</Chip>)}</div>
            )}
          </>
        )}

        {kind === "postcard" && (
          <>
            <div className="sk-scrap-stage sk-scrap-stage-postcard">
              <div className={`sk-postcard-object ${postcard.flipped ? "is-flipped" : ""}`}>
                <div className="sk-postcard-inner">
                  <div className="sk-postcard-face sk-postcard-front">
                    <svg viewBox="0 0 276 174" aria-hidden="true">
                      <circle cx="212" cy="40" r="15" />
                      <path d="M0 120 L52 62 L92 104 L128 70 L182 124 L220 94 L276 130" />
                      <path d="M0 150 C60 132 120 150 190 140 S250 142 276 150" />
                    </svg>
                    <p>greetings from home</p>
                  </div>
                  <div className="sk-postcard-face sk-postcard-back">
                    <p>{postcard.text || "wish you were here."}</p>
                    <i />
                    <div>
                      <span className="sk-postcard-stamp">waqt</span>
                      <b>{postcard.to || "to you"}</b>
                    </div>
                  </div>
                </div>
                <button type="button" onClick={() => setPostcard((p) => ({ ...p, flipped: !p.flipped }))} aria-label="Flip the postcard" />
              </div>
            </div>
            <div className="grid gap-2 sm:grid-cols-[1fr_2fr]">
              <input value={postcard.to} onChange={(e) => setPostcard((p) => ({ ...p, to: e.target.value }))} placeholder="to" aria-label="Postcard recipient" className="sk-scrap-field" />
              <textarea value={postcard.text} onChange={(e) => setPostcard((p) => ({ ...p, text: e.target.value }))} placeholder="write on the back…" aria-label="Postcard message" className="sk-scrap-field min-h-24 resize-y" />
            </div>
          </>
        )}

        <button type="button" onClick={save} disabled={(kind === "note" && !note.text.trim()) || (kind === "postcard" && !postcard.text.trim()) || photoBusy} className="sk-scrap-save">
          add to page <Plus className="h-5 w-5" />
        </button>
      </div>
    </div>
  );
}

export function ScrapbookItemView({ item, deleting = false, onDelete, onOpen }: { item: ScrapbookItem; deleting?: boolean; onDelete: (id: string) => void; onOpen?: (item: ScrapbookItem) => void }) {
  const [flipped, setFlipped] = useState(item.kind === "postcard" ? item.flipped : false);
  return (
    <div data-scrap-id={item.id} className={`sk-scrap-item sk-scrap-item-${item.kind}${deleting ? " is-crumpling" : ""}`}>
      <button type="button" onClick={() => onDelete(item.id)} aria-label={`Delete ${item.kind}`} className="sk-scrap-del"><X className="h-3.5 w-3.5" /></button>
      {item.kind === "note" && (() => {
        const p = PAPERS[item.paper] ?? PAPERS[0];
        const s = SHAPES[item.shape] ?? SHAPES[0];
        return (
          <div className="sk-scrap-sheet">
            <div className="sk-scrap-paper" style={{ width: `min(${s[1]}px, 100%)`, height: s[2], backgroundColor: NOTE_COLORS[item.color]?.[1] ?? NOTE_COLORS[0][1], backgroundImage: p[1], backgroundSize: p[2], backgroundPosition: p[3], clipPath: item.shape === 0 ? "polygon(0 0,100% 0,100% calc(100% - 22px),calc(100% - 22px) 100%,0 100%)" : "none" }}>
              <p>{item.text}</p>
              {item.shape === 0 && <svg className="sk-scrap-fold" viewBox="0 0 26 26" aria-hidden="true"><path d="M0 26 L26 0 L0 0 Z" /></svg>}
            </div>
          </div>
        );
      })()}
      {item.kind === "polaroid" && (
        <button type="button" onClick={() => onOpen?.(item)} aria-label={`Open polaroid ${item.caption || ""}`} className="sk-polaroid-card sk-polaroid-small text-left">
          <div className="sk-polaroid-photo"><Pic pic={item.pic} scribble={item.scribble} sticker={item.sticker} src={item.imageUrl} /></div>
          <p>{item.caption || "today"}</p>
          {item.taggedFriends?.length ? <p className="sk-polaroid-tags">with {item.taggedFriends.map((t) => t.name.split(" ")[0]).join(", ")}</p> : null}
        </button>
      )}
      {item.kind === "postcard" && (
        <button type="button" className={`sk-postcard-object sk-postcard-small ${flipped ? "is-flipped" : ""}`} onClick={() => setFlipped((f) => !f)} aria-label="Flip the postcard">
          <span className="sk-postcard-inner">
            <span className="sk-postcard-face sk-postcard-front">
              <svg viewBox="0 0 276 174" aria-hidden="true"><circle cx="212" cy="40" r="15" /><path d="M0 120 L52 62 L92 104 L128 70 L182 124 L220 94 L276 130" /><path d="M0 150 C60 132 120 150 190 140 S250 142 276 150" /></svg>
              <p>greetings from home</p>
            </span>
            <span className="sk-postcard-face sk-postcard-back"><p>{item.text}</p><i /><span><span className="sk-postcard-stamp">waqt</span><b>{item.to || "to you"}</b></span></span>
          </span>
        </button>
      )}
    </div>
  );
}

/**
 * Whole-card polaroid viewer — opens the polaroid itself (frame + caption +
 * tags), not just the photo. Copy/Download act on the uploaded photo when one
 * exists; drawn polaroids are view-only.
 */
export function PolaroidLightbox({ item, onClose }: { item: ScrapbookItem & { kind: "polaroid" }; onClose: () => void }) {
  const [hint, setHint] = useState<string | null>(null);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [onClose]);

  async function toBlob(): Promise<Blob | null> {
    if (!item.imageUrl) return null;
    try { return await (await fetch(item.imageUrl)).blob(); } catch { return null; }
  }

  async function copy() {
    const blob = await toBlob();
    if (!blob || typeof ClipboardItem === "undefined") { setHint("Couldn't copy — try download."); return; }
    try {
      // ClipboardItem only accepts PNG — transcode when the photo isn't one.
      const png = blob.type === "image/png" ? blob : await new Promise<Blob | null>((resolve) => {
        const img = new Image();
        img.onload = () => {
          const c = document.createElement("canvas");
          c.width = img.naturalWidth; c.height = img.naturalHeight;
          c.getContext("2d")?.drawImage(img, 0, 0);
          c.toBlob((b) => resolve(b), "image/png");
        };
        img.onerror = () => resolve(null);
        img.src = URL.createObjectURL(blob);
      });
      if (!png) throw new Error("transcode");
      await navigator.clipboard.write([new ClipboardItem({ "image/png": png })]);
      setHint("Copied.");
    } catch { setHint("Couldn't copy — try download."); }
  }

  async function download() {
    const blob = await toBlob();
    if (!blob) { setHint("No photo on this polaroid."); return; }
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `polaroid.${blob.type === "image/png" ? "png" : blob.type === "image/webp" ? "webp" : "jpg"}`;
    a.click();
    URL.revokeObjectURL(a.href);
    setHint("Saved to downloads.");
  }

  return (
    <div className="fixed inset-0 z-[130] flex flex-col items-center justify-center p-5" style={{ backgroundColor: "color-mix(in oklab, var(--color-ink) 88%, transparent)" }} onClick={onClose} role="dialog" aria-modal="true" aria-label="Polaroid">
      <button type="button" onClick={onClose} className="absolute right-4 top-4 flex items-center justify-center rounded-full" style={{ color: "var(--color-paper)", minHeight: 44, minWidth: 44 }} aria-label="Close"><X className="h-6 w-6" /></button>
      <div onClick={(e) => e.stopPropagation()} className="sk-polaroid-card sk-polaroid-lightbox">
        <div className="sk-polaroid-photo"><Pic pic={item.pic} scribble={item.scribble} sticker={item.sticker} src={item.imageUrl} /></div>
        <p>{item.caption || "today"}</p>
        {item.taggedFriends?.length ? <p className="sk-polaroid-tags">with {item.taggedFriends.map((t) => t.name).join(", ")}</p> : null}
      </div>
      {item.imageUrl && (
        <div className="mt-5 flex items-center gap-2" onClick={(e) => e.stopPropagation()}>
          <button type="button" onClick={() => void copy()} className="flex items-center gap-2 rounded-full px-4 py-2.5 text-sm font-bold" style={{ backgroundColor: "var(--color-paper)", color: "var(--color-ink)" }}><Copy className="h-4 w-4" /> Copy</button>
          <button type="button" onClick={() => void download()} className="flex items-center gap-2 rounded-full px-4 py-2.5 text-sm font-bold" style={{ backgroundColor: "var(--color-paper)", color: "var(--color-ink)" }}><Download className="h-4 w-4" /> Download</button>
        </div>
      )}
      {hint && <p role="status" className="mt-2 text-xs" style={{ color: "var(--color-paper)" }}>{hint}</p>}
    </div>
  );
}
