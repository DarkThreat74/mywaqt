"use client";

import { useEffect, useState, type ReactNode } from "react";
import { Check } from "lucide-react";
import {
  APPEARANCE_KEYS,
  DEFAULT_APPEARANCE,
  appearanceQueryOverrides,
  applyAppearance,
  readAppearance,
  type AppearancePrefs,
} from "@/lib/appearance";
import { useUISFX } from "@/components/uisfx-provider";

type Patch = Partial<AppearancePrefs>;

type LookId = AppearancePrefs["skin"] | "more";

const skinTiles: { id: LookId; label: string; caption: string; disabled?: boolean }[] = [
  { id: "classic", label: "classic", caption: "the original ui" },
  { id: "sketchbook", label: "sketchbook", caption: "paper, ink & pink" },
  { id: "more", label: "more soon", caption: "future looks", disabled: true },
];

function savePatch(patch: Patch) {
  try {
    for (const [key, value] of Object.entries(patch) as [keyof AppearancePrefs, AppearancePrefs[keyof AppearancePrefs]][]) {
      localStorage.setItem(APPEARANCE_KEYS[key], typeof value === "boolean" ? (value ? "1" : "0") : value);
    }
  } catch { /* private mode — server save still runs */ }
  fetch("/api/settings/prefs", {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(patch),
  }).catch(() => {});
}

function useAppearancePrefs() {
  const [prefs, setPrefs] = useState<AppearancePrefs>(DEFAULT_APPEARANCE);
  const [ready, setReady] = useState(false);

  useEffect(() => {
    try {
      setPrefs(readAppearance(localStorage));
    } finally {
      setReady(true);
    }
  }, []);

  function update(patch: Patch) {
    const next = { ...prefs, ...patch };
    savePatch(patch);
    const overrides = process.env.NODE_ENV === "production"
      ? {}
      : appearanceQueryOverrides(window.location.search);
    applyAppearance(document.documentElement, next, navigator.userAgent, overrides);
    setPrefs(next);
  }

  return { prefs, ready, update };
}

export function ThemeSelector({ value, disabled = false, onChange }: {
  value: "light" | "dark" | "system";
  disabled?: boolean;
  onChange: (value: "light" | "dark" | "system") => void;
}) {
  const themes = [
    { id: "light" as const, label: "light", caption: "bright paper", icon: <circle cx="12" cy="12" r="4" /> },
    { id: "dark" as const, label: "dark", caption: "night ink", icon: <path d="M20 14.5A8 8 0 0 1 9.5 4 8 8 0 1 0 20 14.5Z" /> },
    { id: "system" as const, label: "system", caption: "follow device", icon: <><rect x="4" y="5" width="16" height="11" rx="2" /><path d="M9 19h6" /></> },
  ];
  return (
    <div>
      <p className="text-[11px] font-medium uppercase tracking-wide" style={{ color: "var(--color-ink-muted)" }}>Theme</p>
      <div className="mt-2 grid grid-cols-3 gap-2" role="radiogroup" aria-label="Theme">
        {themes.map((theme) => {
          const active = value === theme.id;
          return (
            <button
              key={theme.id}
              type="button"
              role="radio"
              aria-checked={active}
              disabled={disabled}
              onClick={() => onChange(theme.id)}
              className="appearance-theme-tile group relative min-h-20 overflow-hidden rounded-2xl border px-3 py-3 text-left transition-colors disabled:opacity-60"
              style={{
                borderColor: active ? "var(--color-accent)" : "var(--color-paper-3)",
                backgroundColor: active ? "var(--color-accent-faint)" : "var(--color-paper-2)",
                color: active ? "var(--color-ink)" : "var(--color-ink-soft)",
              }}
            >
              <svg viewBox="0 0 24 24" className="mb-2 h-5 w-5" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
                {theme.icon}
              </svg>
              <span className="block text-xs font-semibold leading-none">{theme.label}</span>
              <span className="mt-1 block text-[9px] leading-tight" style={{ color: "var(--color-ink-muted)" }}>{theme.caption}</span>
              {active && <Check className="absolute right-2 top-2 h-3.5 w-3.5" style={{ color: "var(--color-accent)" }} />}
            </button>
          );
        })}
      </div>
    </div>
  );
}

export default function AppearanceLook() {
  const { prefs, ready, update } = useAppearancePrefs();

  return (
    <div className="mt-5 border-t pt-4" style={{ borderColor: "var(--color-paper-3)" }}>
      <p className="text-xs font-medium" style={{ color: "var(--color-ink)" }}>look</p>
      <p className="mb-3 mt-0.5 text-[11px]" style={{ color: "var(--color-ink-muted)" }}>
        how the whole app is drawn. more looks will come.
      </p>
      <div className="grid grid-cols-3 gap-2" role="radiogroup" aria-label="Interface look">
        {skinTiles.map((tile) => (
          <LookTile
            key={tile.id}
            label={tile.label}
            caption={tile.caption}
            active={prefs.skin === tile.id}
            disabled={!ready || tile.disabled === true}
            preview={tile.id === "sketchbook" ? "sketch" : tile.id === "classic" ? "classic" : "soon"}
            onClick={() => { if (tile.id !== "more") update({ skin: tile.id }); }}
          />
        ))}
      </div>
      <p className="mt-2 text-[10px]" style={{ color: "var(--color-ink-muted)" }}>
        classic keeps your original cream and teal. extra sketchbook options live in miscellaneous.
      </p>

      <SegmentedSetting
        label="size"
        hint="compact shrinks text and spacing"
        value={prefs.size}
        disabled={!ready}
        options={[
          { id: "compact", label: "compact" },
          { id: "regular", label: "regular" },
        ]}
        onChange={(size) => update({ size: size as AppearancePrefs["size"] })}
      />
    </div>
  );
}

export function AppearanceExtras() {
  const { isEnabled: soundEnabled, setEnabled: setSoundEnabled } = useUISFX();
  const { prefs, ready, update } = useAppearancePrefs();

  return (
    <div className="flex flex-col gap-3">
      <SettingToggle
        label="hand-drawn lines, font and motion"
        hint="turn this off for cleaner straight edges"
        checked={prefs.drawn}
        disabled={!ready}
        onChange={(drawn) => update({ drawn })}
      />
      <SegmentedSetting
        label="text"
        hint="handwriting is the sketchbook default; clean serif is easier to scan"
        value={prefs.font}
        disabled={!ready}
        options={[
          { id: "hand", label: "handwriting" },
          { id: "serif", label: "clean serif" },
        ]}
        onChange={(font) => update({ font: font as AppearancePrefs["font"] })}
      />
      <SegmentedSetting
        label="colour"
        hint="soft colour is the default; ink keeps everything black and pink"
        value={prefs.colour}
        disabled={!ready}
        options={[
          { id: "soft", label: "soft colour" },
          { id: "ink", label: "ink & pink" },
        ]}
        onChange={(colour) => update({ colour: colour as AppearancePrefs["colour"] })}
      />
      <SettingToggle
        label="sound effects"
        hint="small pen and paper sounds when you tap"
        checked={soundEnabled}
        disabled={!ready}
        onChange={setSoundEnabled}
      />
    </div>
  );
}

function LookTile({ label, caption, active, disabled, preview, onClick }: {
  label: string;
  caption: string;
  active: boolean;
  disabled: boolean;
  preview: "classic" | "sketch" | "soon";
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      role="radio"
      aria-checked={active}
      disabled={disabled}
      onClick={onClick}
      className="relative flex min-h-20 flex-col items-center justify-center gap-1 rounded-xl border px-2 py-2 transition-colors disabled:cursor-not-allowed disabled:opacity-60"
      style={{
        borderColor: active ? "var(--color-accent)" : "var(--color-paper-3)",
        borderStyle: preview === "soon" ? "dashed" : "solid",
        backgroundColor: active ? "var(--color-accent-faint)" : "var(--color-paper)",
        color: "var(--color-ink)",
      }}
    >
      {preview === "classic" && <ClassicPreview />}
      {preview === "sketch" && <SketchPreview />}
      {preview === "soon" && <span className="text-base" aria-hidden>+</span>}
      <span className="text-[11px] font-medium leading-tight">{label}</span>
      <span className="text-[9px] leading-tight" style={{ color: "var(--color-ink-muted)" }}>{caption}</span>
      {active && <Check className="absolute right-1.5 top-1.5 h-3 w-3" style={{ color: "var(--color-accent)" }} />}
    </button>
  );
}

function ClassicPreview() {
  return (
    <svg viewBox="0 0 42 28" className="h-7 w-10" aria-hidden>
      <rect x="1" y="1" width="40" height="26" rx="4" fill="var(--color-paper)" stroke="var(--color-paper-3)" strokeWidth="1.5" />
      <rect x="7" y="8" width="18" height="3" rx="1.5" fill="var(--color-ink)" />
      <rect x="7" y="14" width="28" height="2" rx="1" fill="var(--color-paper-3)" />
      <rect x="7" y="18" width="22" height="2" rx="1" fill="var(--color-paper-3)" />
      <rect x="29" y="6" width="6" height="6" rx="3" fill="var(--color-accent)" />
    </svg>
  );
}

function SketchPreview() {
  return (
    <svg viewBox="0 0 42 28" className="h-7 w-10" aria-hidden>
      <path d="M4 4c11-2 24-2 34 1 0 8 0 14-2 20-10 2-22 2-31-1-1-7-1-13-1-20z" fill="var(--color-paper-2)" stroke="var(--color-ink)" strokeWidth="1.5" strokeLinecap="round" />
      <path d="M10 10c6-1 12-1 17 0" fill="none" stroke="var(--color-ink)" strokeWidth="1.4" strokeLinecap="round" />
      <path d="M10 15c8-1 15-1 21 0" fill="none" stroke="var(--color-paper-3)" strokeWidth="1.4" strokeLinecap="round" />
      <path d="M8 20c7 2 15 2 24-1" fill="none" stroke="var(--color-accent)" strokeWidth="3" strokeLinecap="round" opacity=".45" />
    </svg>
  );
}

function ChoiceButton({ active, disabled, onClick, children }: {
  active: boolean;
  disabled: boolean;
  onClick: () => void;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      aria-pressed={active}
      disabled={disabled}
      onClick={onClick}
      className="min-h-9 rounded-full border px-4 text-xs font-medium transition-colors disabled:opacity-60"
      style={{
        borderColor: active ? "var(--color-accent)" : "var(--color-paper-3)",
        backgroundColor: active ? "var(--color-accent)" : "transparent",
        color: active ? "var(--color-paper)" : "var(--color-ink)",
      }}
    >
      {children}
    </button>
  );
}

function SegmentedSetting({ label, hint, value, options, disabled, onChange }: {
  label: string;
  hint: string;
  value: string;
  options: { id: string; label: string }[];
  disabled: boolean;
  onChange: (value: string) => void;
}) {
  return (
    <div className="mt-3 border-t pt-3" style={{ borderColor: "var(--color-paper-3)" }}>
      <p className="text-xs font-medium" style={{ color: "var(--color-ink)" }}>{label}</p>
      <p className="mb-3 mt-0.5 text-[11px]" style={{ color: "var(--color-ink-muted)" }}>{hint}</p>
      <div className="flex gap-2">
        {options.map((option) => (
          <ChoiceButton key={option.id} active={value === option.id} disabled={disabled} onClick={() => onChange(option.id)}>
            {option.label}
          </ChoiceButton>
        ))}
      </div>
    </div>
  );
}

function SettingToggle({ label, hint, checked, disabled, onChange }: {
  label: string;
  hint?: string;
  checked: boolean;
  disabled: boolean;
  onChange: (checked: boolean) => void;
}) {
  return (
    <div className="mt-3 flex items-center justify-between gap-3 border-t pt-3" style={{ borderColor: "var(--color-paper-3)" }}>
      <div className="min-w-0">
        <p className="text-xs font-medium" style={{ color: "var(--color-ink)" }}>{label}</p>
        {hint && <p className="mt-0.5 text-[10px]" style={{ color: "var(--color-ink-muted)" }}>{hint}</p>}
      </div>
      <button
        type="button"
        role="switch"
        aria-checked={checked}
        disabled={disabled}
        onClick={() => onChange(!checked)}
        className="relative h-6 w-11 shrink-0 rounded-full transition-colors disabled:opacity-60"
        style={{
          backgroundColor: checked ? "var(--color-accent-faint)" : "var(--color-paper-3)",
          boxShadow: "inset 0 0 0 1.5px var(--color-accent)",
        }}
        aria-label={label}
      >
        <span
          className="absolute top-0.5 h-5 w-5 rounded-full transition-[left]"
          style={{ backgroundColor: checked ? "var(--color-accent)" : "var(--color-paper)", left: checked ? 22 : 2 }}
        />
      </button>
    </div>
  );
}
