"use client";

import { useEffect, useMemo, useState } from "react";
import {
  CalendarDays,
  ChevronLeft,
  ChevronRight,
  CreditCard,
  ImagePlus,
  List,
  Loader2,
  Pencil,
  Plus,
  Receipt,
  Trash2,
  X,
} from "lucide-react";
import type { Expense, Subscription } from "@/lib/db/schema";
import SpendingLog, { TAGS, compressPhoto } from "./SpendingLog";
import {
  type Cycle,
  daysUntil,
  formatMoney,
  monthlyCents,
  nextRenewal,
  paymentDates,
  paymentsElapsed,
  renewalsInMonth,
} from "@/lib/subscriptions/math";

// Palette offered in the picker — ink/adjacent tones on-theme with the app.
const SUB_COLORS = [
  "#c2410c", "#0f766e", "#1d4ed8", "#a21caf",
  "#b45309", "#475569", "#be123c", "#15803d",
  "#7c3aed", "#0891b2", "#db2777", "#65a30d",
  "#ea580c", "#334155", "#9333ea", "#ca8a04",
];
const CURRENCIES = ["USD", "EUR", "GBP", "CAD", "AUD", "SAR", "AED", "PKR", "INR"];

type View = "list" | "calendar";

interface FormState {
  company: string;
  plan: string;
  amount: string;
  currency: string;
  cycle: Cycle;
  startDate: string;
  remindDays: string;
  color: string;
}

const emptyForm = (): FormState => ({
  company: "",
  plan: "",
  amount: "",
  currency: "USD",
  cycle: "monthly",
  startDate: new Date().toLocaleDateString("en-CA"),
  remindDays: "3",
  color: SUB_COLORS[0],
});

interface Enriched extends Subscription {
  next: Date;
  inDays: number;
  spentCents: number;
}

// List API strips photo bytes — only the fields the feed needs.
type ExpenseLite = Pick<Expense, "id" | "tag" | "amountCents" | "currency" | "occurredOn" | "place" | "detail" | "quantity" | "unit">;

type MoneyTab = "subs" | "all" | string;

interface ExpFormState {
  tag: string;
  amount: string;
  quantity: string;
  place: string;
  detail: string;
  occurredOn: string;
  photoB64: string | null;
  photoMime: string | null;
  photoUrl: string | null;
}

const emptyExpForm = (): ExpFormState => ({
  tag: "gas",
  amount: "",
  quantity: "",
  place: "",
  detail: "",
  occurredOn: new Date().toLocaleDateString("en-CA"),
  photoB64: null,
  photoMime: null,
  photoUrl: null,
});

// Readable text color for user-picked fill colors.
function onColor(hex: string) {
  const n = parseInt(hex.slice(1), 16);
  const lum = (0.299 * ((n >> 16) & 255) + 0.587 * ((n >> 8) & 255) + 0.114 * (n & 255)) / 255;
  return lum > 0.6 ? "#1a1815" : "#ffffff";
}

function tagMeta(id: string) {
  return TAGS.find((t) => t.id === id) ?? { id, label: id.charAt(0).toUpperCase() + id.slice(1), icon: Receipt, unit: null, qtyLabel: null, placeLabel: "Place (optional)", detailLabel: null, photo: false };
}

const toDayStr = (d: Date) => d.toLocaleDateString("en-CA");

export default function SubscriptionsClient() {
  // Seed synchronously — offline the fetches 503 and the page used to
  // render an empty list (indistinguishable from "no subscriptions").
  const [seed] = useState(() => {
    try {
      const s = localStorage.getItem("subs:list");
      const e = localStorage.getItem("expenses:list");
      return {
        subs: s ? (JSON.parse(s) as Subscription[]) : null,
        expenses: e ? (JSON.parse(e) as ExpenseLite[]) : null,
      };
    } catch { return { subs: null, expenses: null }; }
  });
  const [subs, setSubs] = useState<Subscription[]>(seed.subs ?? []);
  const [loaded, setLoaded] = useState(!!seed.subs);
  const [view, setView] = useState<View>("list");
  const [adding, setAdding] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [form, setForm] = useState<FormState>(emptyForm);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [calYear, setCalYear] = useState(() => new Date().getFullYear());
  const [calMonth, setCalMonth] = useState(() => new Date().getMonth());
  const [moneyTab, setMoneyTab] = useState<MoneyTab>("subs");
  const [logOpen, setLogOpen] = useState(false);
  const [confirmDiscardLog, setConfirmDiscardLog] = useState(false);
  const [logKind, setLogKind] = useState<"sub" | string>("sub");
  const [newTagName, setNewTagName] = useState("");
  const [expForm, setExpForm] = useState<ExpFormState>(emptyExpForm);
  const [expenses, setExpenses] = useState<ExpenseLite[]>(seed.expenses ?? []);
  const [expBusy, setExpBusy] = useState(false);
  const [expError, setExpError] = useState<string | null>(null);
  const [photoBusy, setPhotoBusy] = useState(false);

  useEffect(() => {
    fetch("/api/subscriptions")
      .then((r) => (r.ok ? r.json() : Promise.reject()))
      .then((d) => {
        const s = d.subscriptions ?? [];
        setSubs(s);
        try { localStorage.setItem("subs:list", JSON.stringify(s)); } catch {}
      })
      .catch(() => null)
      .finally(() => setLoaded(true));
  }, []);

  useEffect(() => {
    const load = () =>
      fetch("/api/expenses")
        .then((r) => (r.ok ? r.json() : Promise.reject()))
        .then((d) => {
          const ex = d.expenses ?? [];
          setExpenses(ex);
          try { localStorage.setItem("expenses:list", JSON.stringify(ex)); } catch {}
        })
        .catch(() => null);
    void load();
    window.addEventListener("waqt:expense-logged", load);
    return () => window.removeEventListener("waqt:expense-logged", load);
  }, []);

  // Tag tabs — only tags that actually have entries, in first-seen order.
  const tagTabs = useMemo(() => {
    const seen = new Map<string, number>();
    for (const e of expenses) seen.set(e.tag, (seen.get(e.tag) ?? 0) + 1);
    return [...seen.entries()].map(([id, count]) => ({ ...tagMeta(id), count }));
  }, [expenses]);

  const openLog = () => {
    setLogOpen(true);
    setLogKind("sub");
    setNewTagName("");
    setExpForm(emptyExpForm());
    setExpError(null);
    setConfirmDiscardLog(false);
  };

  async function saveExpense(e: React.FormEvent) {
    e.preventDefault();
    const amount = parseFloat(expForm.amount);
    const tag = logKind === "new-tag" ? newTagName.trim().toLowerCase().replace(/\s+/g, "-") : logKind;
    if (!tag || !Number.isFinite(amount) || amount <= 0 || !expForm.occurredOn) {
      setExpError("Amount and date are required.");
      return;
    }
    setExpBusy(true);
    setExpError(null);
    const meta = tagMeta(tag);
    const quantity = expForm.quantity ? parseFloat(expForm.quantity) : null;
    try {
      const res = await fetch("/api/expenses", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          tag,
          amount,
          currency: "USD",
          occurredOn: expForm.occurredOn,
          quantity,
          unit: meta.unit && quantity ? meta.unit : null,
          place: expForm.place.trim() || null,
          detail: expForm.detail.trim() || null,
          photo: expForm.photoB64,
          photoMime: expForm.photoB64 ? expForm.photoMime : null,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok && (data.expense || data.offline)) {
        setLogOpen(false);
        setExpForm(emptyExpForm());
        setMoneyTab(tag);
        window.dispatchEvent(new Event("waqt:expense-logged"));
      } else {
        setExpError(data.error || "Could not save");
      }
    } catch {
      setExpError("Network error — entry not saved");
    } finally {
      setExpBusy(false);
    }
  }

  // Enrich each ACTIVE subscription with derived renewal data;
  // cancelled ones only keep their lifetime spend.
  const active = useMemo(() => subs.filter((s) => !s.cancelledAt), [subs]);
  const cancelled = useMemo(() => subs.filter((s) => !!s.cancelledAt), [subs]);

  const enriched: Enriched[] = useMemo(
    () =>
      active
        .map((s) => {
          const next = nextRenewal(s.startDate, s.cycle);
          return {
            ...s,
            next,
            inDays: daysUntil(next),
            spentCents: paymentsElapsed(s.startDate, s.cycle) * s.amountCents,
          };
        })
        .sort((a, b) => a.inDays - b.inDays),
    [active],
  );

  // Totals grouped by currency — never summed across currencies.
  const totals = useMemo(() => {
    const byCur = new Map<string, { cur: string; monthly: number; yearly: number; spent: number }>();
    const get = (cur: string) => {
      let e = byCur.get(cur);
      if (!e) { e = { cur, monthly: 0, yearly: 0, spent: 0 }; byCur.set(cur, e); }
      return e;
    };
    for (const s of active) get(s.currency).monthly += monthlyCents(s.amountCents, s.cycle);
    for (const s of subs) get(s.currency).spent += paymentsElapsed(s.startDate, s.cycle) * s.amountCents;
    for (const e of byCur.values()) e.yearly = e.monthly * 12;
    return { byCurrency: [...byCur.values()] };
  }, [active, subs]);

  // Expense totals by currency, for the "everything" figure.
  const expByCur = useMemo(() => {
    const m = new Map<string, number>();
    for (const e of expenses) m.set(e.currency ?? "USD", (m.get(e.currency ?? "USD") ?? 0) + e.amountCents);
    return m;
  }, [expenses]);

  // "All" feed — every dollar actually paid, chronological. Subscription
  // payments are generated from start dates/cycles (cancelled subs stop at
  // their cancel date); expenses are logged entries. Grouped by month.
  const allFeed = useMemo(() => {
    type Item = { key: string; date: string; label: string; note: string; amountCents: number; currency: string; color: string };
    const items: Item[] = [];
    for (const s of subs) {
      const until = s.cancelledAt ? new Date(s.cancelledAt) : new Date();
      for (const d of paymentDates(s.startDate, s.cycle, until)) {
        items.push({
          key: `s${s.id}-${toDayStr(d)}`,
          date: toDayStr(d),
          label: s.company + (s.plan ? ` ${s.plan}` : ""),
          note: "subscription",
          amountCents: s.amountCents,
          currency: s.currency,
          color: s.color,
        });
      }
    }
    for (const e of expenses) {
      const meta = tagMeta(e.tag);
      items.push({
        key: `e${e.id}`,
        date: e.occurredOn,
        label: e.place || meta.label,
        note: e.detail ? `${meta.label} · ${e.detail}` : meta.label,
        amountCents: e.amountCents,
        currency: e.currency ?? "USD",
        color: "var(--color-ink-muted)",
      });
    }
    items.sort((a, b) => b.date.localeCompare(a.date));
    const groups = new Map<string, { label: string; items: Item[]; totals: Map<string, number> }>();
    for (const it of items) {
      const mk = it.date.slice(0, 7);
      const g = groups.get(mk) ?? {
        label: new Date(it.date + "T00:00:00").toLocaleDateString("en-US", { month: "long", year: "numeric" }),
        items: [],
        totals: new Map<string, number>(),
      };
      g.items.push(it);
      g.totals.set(it.currency, (g.totals.get(it.currency) ?? 0) + it.amountCents);
      groups.set(mk, g);
    }
    return [...groups.values()];
  }, [subs, expenses]);

  // Renewals landing in the viewed calendar month
  const calDays = useMemo(() => {
    const map = new Map<number, Enriched[]>();
    for (const s of enriched) {
      for (const day of renewalsInMonth(s, calYear, calMonth)) {
        const arr = map.get(day) ?? [];
        arr.push(s);
        map.set(day, arr);
      }
    }
    return map;
  }, [enriched, calYear, calMonth]);

  function shiftMonth(delta: number) {
    const d = new Date(calYear, calMonth + delta, 1);
    setCalYear(d.getFullYear());
    setCalMonth(d.getMonth());
  }

  function startEdit(s: Subscription) {
    setEditingId(s.id);
    setAdding(false);
    setForm({
      company: s.company,
      plan: s.plan ?? "",
      amount: (s.amountCents / 100).toString(),
      currency: s.currency,
      cycle: s.cycle,
      startDate: s.startDate,
      remindDays: String(s.remindDaysBefore),
      color: s.color,
    });
    setError(null);
  }

  async function saveForm(e: React.FormEvent) {
    e.preventDefault();
    const amount = parseFloat(form.amount);
    if (!form.company.trim() || !Number.isFinite(amount) || amount <= 0 || !form.startDate) {
      setError("Company, a positive amount, and a first bill date are required.");
      return;
    }
    setBusy(true);
    setError(null);
    const payload = {
      company: form.company.trim(),
      plan: form.plan.trim() || null,
      amount,
      currency: form.currency,
      cycle: form.cycle,
      startDate: form.startDate,
      remindDaysBefore: parseInt(form.remindDays, 10) || 0,
      color: form.color,
    };
    try {
      const res = editingId
        ? await fetch("/api/subscriptions", {
            method: "PATCH",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ id: editingId, ...payload }),
          })
        : await fetch("/api/subscriptions", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(payload),
          });
      const data = await res.json().catch(() => ({}));
      const sub: Subscription | undefined = data.subscription;
      if (res.ok && (sub || data.offline)) {
        // Offline 202s echo a synthetic subscription — apply it optimistically;
        // the queued write resolves to the same id via clientId on sync.
        const applied: Subscription = sub ?? {
          id: data.tempId as string,
          userId: "",
          company: payload.company,
          plan: payload.plan,
          amountCents: Math.round(payload.amount * 100),
          currency: payload.currency,
          cycle: payload.cycle,
          startDate: payload.startDate,
          remindDaysBefore: payload.remindDaysBefore,
          color: payload.color,
          cancelledAt: null,
          lastRenewalNotifiedOn: null,
          createdAt: new Date(),
          updatedAt: new Date(),
        };
        setSubs((prev) =>
          editingId
            ? prev.map((s) => (s.id === editingId ? { ...s, ...applied, id: editingId } : s))
            : [...prev, applied],
        );
        setForm(emptyForm());
        setAdding(false);
        setEditingId(null);
      } else {
        setError(data.error || "Could not save");
      }
    } catch {
      setError("Network error — try again");
    } finally {
      setBusy(false);
    }
  }

  async function setCancelled(id: string, cancelled: boolean) {
    try {
      const res = await fetch("/api/subscriptions", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id, cancelled }),
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok && (data.subscription || data.offline)) {
        setSubs((prev) =>
          prev.map((s) =>
            s.id === id
              ? { ...s, cancelledAt: cancelled ? new Date() : null }
              : s,
          ),
        );
        if (cancelled) setEditingId(null);
      } else {
        setError("Could not update the subscription — try again.");
      }
    } catch {
      setError("Network error — subscription not updated.");
    }
  }

  async function remove(id: string) {
    try {
      const res = await fetch(`/api/subscriptions?id=${id}`, { method: "DELETE" });
      // Offline deletes come back 202 — still apply optimistically
      if (res.ok || res.status === 202) {
        setSubs((prev) => prev.filter((s) => s.id !== id));
      } else {
        setError("Could not delete — try again.");
      }
    } catch {
      setError("Network error — not deleted.");
    } finally {
      setConfirmDeleteId(null);
    }
  }

  // The Log sheet can hold a half-filled expense — don't let a stray
  // backdrop tap throw it away silently.
  function tryCloseLog() {
    const dirty = !!(expForm.amount || expForm.quantity || expForm.place || expForm.detail || expForm.photoB64 || (logKind === "new-tag" && newTagName.trim()));
    if (dirty) setConfirmDiscardLog(true);
    else setLogOpen(false);
  }

  const dueSoon = (s: Enriched) => s.inDays <= s.remindDaysBefore;

  return (
    <div className="sk-page-money mx-auto w-full max-w-3xl px-4 py-6 sm:px-6 sm:py-8">
      {/* Header */}
      <div className="sk-topbar relative flex items-center justify-between">
        <button type="button" onClick={() => window.history.back()} className="sk-back" aria-label="Back">‹</button>
        <h1 className="sk-title text-2xl font-semibold tracking-tight sm:text-3xl" style={{ color: "var(--color-ink)" }}>
          money
        </h1>
        <span className="sk-topchip">{new Date(calYear, calMonth).toLocaleDateString("en-US", { month: "short" }).toLowerCase()}</span>
      </div>

      {/* Money section picker — a dropdown instead of a sideways-scrolling
          tab strip (the per-tag row duplicated the Log modal's selector).
          Log button stays at the right end. */}
      <div className="mt-4 flex items-center gap-2 border-b pb-2" style={{ borderColor: "var(--color-paper-3)" }}>
        <select
          value={moneyTab}
          onChange={(e) => setMoneyTab(e.target.value)}
          aria-label="Money section"
          className="min-w-0 flex-1 rounded-lg border px-3 py-2 text-sm font-medium outline-none"
          style={{ borderColor: "var(--color-paper-3)", backgroundColor: "var(--color-paper)", color: "var(--color-ink)" }}
        >
          <option value="subs">Subscriptions</option>
          {tagTabs.map((t) => (
            <option key={t.id} value={t.id}>{t.label}</option>
          ))}
          <option value="all">All</option>
        </select>
        <button
          onClick={openLog}
          className="sk-primary flex shrink-0 items-center gap-1 rounded-full px-3 py-1.5 text-xs font-semibold transition-opacity hover:opacity-90"
          style={{ backgroundColor: "var(--color-ink)", color: "var(--color-paper)", minHeight: 32 }}
        >
          <Plus className="h-3.5 w-3.5" /> Log
        </button>
      </div>

      {/* ── Subscriptions tab ── */}
      {moneyTab === "subs" && (
        <>
          <div className="mt-3 flex justify-end">
            <div
              className="sk-segment flex rounded-lg border p-0.5"
              style={{ borderColor: "var(--color-paper-3)", backgroundColor: "var(--color-paper-2)" }}
              role="tablist"
              aria-label="View"
            >
              {(["list", "calendar"] as const).map((v) => (
                <button
                  key={v}
                  role="tab"
                  aria-selected={view === v}
                  onClick={() => setView(v)}
                  className="flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium transition-colors"
                  style={{
                    backgroundColor: view === v ? "var(--color-paper)" : "transparent",
                    color: view === v ? "var(--color-ink)" : "var(--color-ink-muted)",
                  }}
                >
                  {v === "list" ? <List className="h-3.5 w-3.5" /> : <CalendarDays className="h-3.5 w-3.5" />}
                  {v === "list" ? "List" : "Calendar"}
                </button>
              ))}
            </div>
          </div>

          {/* Stats band — editorial figures, not cards. One cluster per
              currency; monthly/yearly are projections from billing cycles,
              spent is modeled from elapsed payments. */}
          {subs.length > 0 && (
            <div className="mt-3 flex flex-wrap items-baseline gap-x-8 gap-y-3 border-b pb-5" style={{ borderColor: "var(--color-paper-3)" }}>
              {totals.byCurrency.map((t) => (
                <div key={t.cur} className="flex flex-wrap items-baseline gap-x-8 gap-y-3">
                  <div>
                    <p className="text-3xl font-semibold tracking-tight tabular-nums sm:text-4xl" style={{ color: "var(--color-ink)" }}>
                      {formatMoney(t.monthly, t.cur)}
                    </p>
                    <p className="mt-0.5 text-[11px] font-medium uppercase tracking-[0.14em]" style={{ color: "var(--color-ink-muted)" }}>
                      projected / month{totals.byCurrency.length > 1 ? ` · ${t.cur}` : ""}
                    </p>
                  </div>
                  <div>
                    <p className="text-lg font-semibold tabular-nums" style={{ color: "var(--color-ink-soft)" }}>
                      {formatMoney(t.yearly, t.cur)}
                    </p>
                    <p className="text-[11px] font-medium uppercase tracking-[0.14em]" style={{ color: "var(--color-ink-muted)" }}>
                      projected / year
                    </p>
                  </div>
                  <div>
                    <p className="text-lg font-semibold tabular-nums" style={{ color: "var(--color-warmth)" }}>
                      {formatMoney(t.spent, t.cur)}
                    </p>
                    <p className="text-[11px] font-medium uppercase tracking-[0.14em]" style={{ color: "var(--color-ink-muted)" }}>
                      spent so far
                    </p>
                  </div>
                </div>
              ))}
              <p className="ml-auto text-xs" style={{ color: "var(--color-ink-muted)" }}>
                {active.length} active
              </p>
            </div>
          )}

          {error && <p className="mt-4 text-sm" style={{ color: "var(--color-error)" }}>{error}</p>}

      {/* Add / edit form */}
      {(adding || editingId) && (
        <form
          onSubmit={saveForm}
          className="sk-card mt-5 rounded-2xl border p-4 sm:p-5"
          style={{ borderColor: "var(--color-paper-3)", backgroundColor: "var(--color-paper-2)" }}
        >
          <div className="flex items-center justify-between">
            <p className="text-sm font-semibold" style={{ color: "var(--color-ink)" }}>
              {editingId ? "Edit subscription" : "New subscription"}
            </p>
            <button
              type="button"
              onClick={() => { setAdding(false); setEditingId(null); setForm(emptyForm()); setError(null); }}
              className="rounded-md p-1 transition-colors hover:bg-[var(--color-paper-3)]"
              style={{ color: "var(--color-ink-muted)" }}
              aria-label="Close form"
            >
              <X className="h-4 w-4" />
            </button>
          </div>

          <div className="mt-4 grid gap-3 sm:grid-cols-2">
            <label className="block">
              <span className="mb-1 block text-[11px] font-medium uppercase tracking-wide" style={{ color: "var(--color-ink-muted)" }}>Company</span>
              <input
                autoFocus
                value={form.company}
                onChange={(e) => setForm({ ...form, company: e.target.value })}
                placeholder="Amazon"
                className="w-full rounded-lg border px-3 py-2 text-sm outline-none"
                style={{ borderColor: "var(--color-paper-3)", backgroundColor: "var(--color-paper)", color: "var(--color-ink)" }}
              />
            </label>
            <label className="block">
              <span className="mb-1 block text-[11px] font-medium uppercase tracking-wide" style={{ color: "var(--color-ink-muted)" }}>Plan</span>
              <input
                value={form.plan}
                onChange={(e) => setForm({ ...form, plan: e.target.value })}
                placeholder="Prime"
                className="w-full rounded-lg border px-3 py-2 text-sm outline-none"
                style={{ borderColor: "var(--color-paper-3)", backgroundColor: "var(--color-paper)", color: "var(--color-ink)" }}
              />
            </label>
            <div className="grid grid-cols-[1fr_auto] gap-2">
              <label className="block">
                <span className="mb-1 block text-[11px] font-medium uppercase tracking-wide" style={{ color: "var(--color-ink-muted)" }}>Amount</span>
                <input
                  type="number"
                  min="0.01"
                  step="0.01"
                  inputMode="decimal"
                  value={form.amount}
                  onChange={(e) => setForm({ ...form, amount: e.target.value })}
                  placeholder="14.99"
                  className="w-full rounded-lg border px-3 py-2 text-sm outline-none"
                  style={{ borderColor: "var(--color-paper-3)", backgroundColor: "var(--color-paper)", color: "var(--color-ink)" }}
                />
              </label>
              <label className="block">
                <span className="mb-1 block text-[11px] font-medium uppercase tracking-wide" style={{ color: "var(--color-ink-muted)" }}>Currency</span>
                <select
                  value={form.currency}
                  onChange={(e) => setForm({ ...form, currency: e.target.value })}
                  className="w-full rounded-lg border px-2 py-2 text-sm outline-none"
                  style={{ borderColor: "var(--color-paper-3)", backgroundColor: "var(--color-paper)", color: "var(--color-ink)" }}
                >
                  {CURRENCIES.map((c) => <option key={c} value={c}>{c}</option>)}
                </select>
              </label>
            </div>
            <div>
              <span className="mb-1 block text-[11px] font-medium uppercase tracking-wide" style={{ color: "var(--color-ink-muted)" }}>Billing</span>
              <div className="flex rounded-lg border p-0.5" style={{ borderColor: "var(--color-paper-3)", backgroundColor: "var(--color-paper)" }}>
                {(["monthly", "yearly"] as const).map((c) => (
                  <button
                    key={c}
                    type="button"
                    onClick={() => setForm({ ...form, cycle: c })}
                    className="flex-1 rounded-md py-1.5 text-xs font-medium capitalize transition-colors"
                    style={{
                      backgroundColor: form.cycle === c ? "var(--color-ink)" : "transparent",
                      color: form.cycle === c ? "var(--color-paper)" : "var(--color-ink-muted)",
                    }}
                  >
                    {c}
                  </button>
                ))}
              </div>
            </div>
            <label className="block">
              <span className="mb-1 block text-[11px] font-medium uppercase tracking-wide" style={{ color: "var(--color-ink-muted)" }}>
                First bill date
              </span>
              <input
                type="date"
                value={form.startDate}
                onChange={(e) => setForm({ ...form, startDate: e.target.value })}
                className="w-full rounded-lg border px-3 py-2 text-sm outline-none"
                style={{ borderColor: "var(--color-paper-3)", backgroundColor: "var(--color-paper)", color: "var(--color-ink)" }}
              />
            </label>
            <label className="block">
              <span className="mb-1 block text-[11px] font-medium uppercase tracking-wide" style={{ color: "var(--color-ink-muted)" }}>
                Remind me — days before
              </span>
              <input
                type="number"
                min={0}
                max={90}
                value={form.remindDays}
                onChange={(e) => setForm({ ...form, remindDays: e.target.value })}
                className="w-full rounded-lg border px-3 py-2 text-sm outline-none"
                style={{ borderColor: "var(--color-paper-3)", backgroundColor: "var(--color-paper)", color: "var(--color-ink)" }}
              />
            </label>
          </div>

          <div className="mt-4">
            <span className="mb-1.5 block text-[11px] font-medium uppercase tracking-wide" style={{ color: "var(--color-ink-muted)" }}>Color</span>
            <div className="flex flex-wrap gap-2">
              {SUB_COLORS.map((c) => {
                const taken = subs.some((s) => s.color === c && s.id !== editingId);
                return (
                  <button
                    key={c}
                    type="button"
                    onClick={() => setForm({ ...form, color: c })}
                    className="relative h-7 w-7 rounded-full transition-transform"
                    style={{
                      backgroundColor: c,
                      outline: form.color === c ? `2px solid ${c}` : "none",
                      outlineOffset: 2,
                      opacity: form.color === c ? 1 : taken ? 0.45 : 0.65,
                    }}
                    aria-label={taken ? `Color ${c} — already in use` : `Color ${c}`}
                    title={taken ? "Already in use" : undefined}
                  >
                    {taken && (
                      <span
                        className="absolute inset-0 m-auto h-1.5 w-1.5 rounded-full"
                        style={{ backgroundColor: "var(--color-paper)" }}
                        aria-hidden
                      />
                    )}
                  </button>
                );
              })}
            </div>
          </div>

          <div className="mt-5 flex gap-2">
            <button
              type="submit"
              disabled={busy}
              className="sk-primary inline-flex items-center gap-2 rounded-full px-6 py-2.5 text-sm font-medium transition-opacity hover:opacity-90 disabled:opacity-50"
              style={{ backgroundColor: "var(--color-ink)", color: "var(--color-paper)" }}
            >
              {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : editingId ? "Save changes" : "Add subscription"}
            </button>
            <button
              type="button"
              onClick={() => { setAdding(false); setEditingId(null); setForm(emptyForm()); setError(null); }}
              className="rounded-full px-4 py-2.5 text-sm font-medium"
              style={{ color: "var(--color-ink-muted)" }}
            >
              Cancel
            </button>
          </div>

          {editingId && (
            <div className="mt-4 flex items-center justify-between border-t pt-4" style={{ borderColor: "var(--color-paper-3)" }}>
              <p className="text-xs" style={{ color: "var(--color-ink-muted)" }}>
                Not subscribed anymore? Cancelling keeps everything you already paid.
              </p>
              <button
                type="button"
                onClick={() => void setCancelled(editingId, true)}
                className="shrink-0 rounded-full border px-3 py-1.5 text-xs font-medium transition-colors hover:bg-[var(--color-paper)]"
                style={{ borderColor: "var(--color-warmth)", color: "var(--color-warmth)" }}
              >
                Cancel subscription
              </button>
            </div>
          )}
        </form>
      )}

      {/* Content */}
      {!loaded ? (
        <div className="flex justify-center py-16">
          <Loader2 className="h-5 w-5 animate-spin" style={{ color: "var(--color-ink-muted)" }} />
        </div>
      ) : subs.length === 0 ? (
        <div className="flex flex-col items-center py-16 text-center">
          <CreditCard className="mb-3 h-8 w-8" style={{ color: "var(--color-ink-muted)", opacity: 0.4 }} />
          <p className="text-sm" style={{ color: "var(--color-ink-muted)" }}>
            No subscriptions yet — add the first one above.
          </p>
        </div>
      ) : view === "list" ? (
        /* ── List view — sorted by next renewal ── */
        <div className="mt-5 flex flex-col">
          {/* Next renewal hero strip */}
          {enriched[0] && (
            <div className="sk-nextup mb-2 flex items-center gap-3 rounded-xl px-4 py-3">
              <span className="sk-doodle sk-art-receipt" aria-hidden="true" />
              <p className="min-w-0 flex-1 truncate text-sm">
                <span className="font-semibold">next up:</span>{" "}
                {enriched[0].company}{enriched[0].plan ? ` ${enriched[0].plan}` : ""} — {formatMoney(enriched[0].amountCents, enriched[0].currency)}
              </p>
              <span className="sk-pill shrink-0 px-2.5 py-1 text-xs font-semibold tabular-nums">
                {enriched[0].inDays === 0 ? "today" : `in ${enriched[0].inDays}d`}
              </span>
            </div>
          )}
          {enriched.map((s) => (
            <div
              key={s.id}
              className="sk-mrow2 flex items-center gap-3 border-b py-3 last:border-0"
              style={{ borderColor: "var(--color-paper-3)" }}
            >
              <div className="sk-stamp h-2.5 w-2.5 shrink-0 rounded-full" style={{ backgroundColor: s.color }} aria-hidden />
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-medium" style={{ color: "var(--color-ink)" }}>
                  {s.company}
                  {s.plan && <span style={{ color: "var(--color-ink-muted)" }}> · {s.plan}</span>}
                </p>
                <p className="text-xs" style={{ color: "var(--color-ink-muted)" }}>
                  {formatMoney(s.amountCents, s.currency)}/{s.cycle === "monthly" ? "mo" : "yr"}
                  {s.spentCents > 0 && ` · ${formatMoney(s.spentCents, s.currency)} spent`}
                </p>
              </div>
              <span
                className="shrink-0 rounded-full px-2.5 py-1 text-[11px] font-semibold tabular-nums"
                style={
                  s.inDays === 0
                    ? { backgroundColor: "var(--color-accent)", color: "var(--color-paper)" }
                    : dueSoon(s)
                      ? { backgroundColor: "var(--color-warmth-faint)", color: "var(--color-warmth)" }
                      : { backgroundColor: "var(--color-paper-2)", color: "var(--color-ink-soft)" }
                }
                title={s.next.toLocaleDateString("en-US", { month: "long", day: "numeric", year: "numeric" })}
              >
                {s.inDays === 0 ? "due today" : `in ${s.inDays}d`}
              </span>
              <button
                onClick={() => startEdit(s)}
                className="shrink-0 rounded-md p-1.5 transition-colors hover:bg-[var(--color-paper-2)]"
                style={{ color: "var(--color-ink-muted)" }}
                aria-label={`Edit ${s.company}`}
              >
                <Pencil className="h-3.5 w-3.5" />
              </button>
              {confirmDeleteId === s.id ? (
                <button
                  onClick={() => void remove(s.id)}
                  className="max-w-40 shrink-0 truncate rounded-md px-2 py-1 text-[11px] font-semibold"
                  style={{ backgroundColor: "var(--color-error)", color: "var(--color-paper)" }}
                >
                  Delete {s.company}?
                </button>
              ) : (
                <button
                  onClick={() => setConfirmDeleteId(s.id)}
                  className="shrink-0 rounded-md p-1.5 transition-colors hover:bg-[var(--color-paper-2)]"
                  style={{ color: "var(--color-ink-muted)" }}
                  aria-label={`Delete ${s.company}`}
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              )}
            </div>
          ))}
        </div>
      ) : (
        /* ── Calendar view — renewals on a month grid ── */
        <div className="mt-5">
          <div className="flex items-center justify-between">
            <button
              onClick={() => shiftMonth(-1)}
              className="rounded-md p-1.5 transition-colors hover:bg-[var(--color-paper-2)]"
              style={{ color: "var(--color-ink-muted)" }}
              aria-label="Previous month"
            >
              <ChevronLeft className="h-4 w-4" />
            </button>
            <p className="text-sm font-semibold" style={{ color: "var(--color-ink)" }}>
              {new Date(calYear, calMonth).toLocaleDateString("en-US", { month: "long", year: "numeric" })}
            </p>
            <button
              onClick={() => shiftMonth(1)}
              className="rounded-md p-1.5 transition-colors hover:bg-[var(--color-paper-2)]"
              style={{ color: "var(--color-ink-muted)" }}
              aria-label="Next month"
            >
              <ChevronRight className="h-4 w-4" />
            </button>
          </div>

          <div className="mt-3 grid grid-cols-7 gap-1">
            {["S", "M", "T", "W", "T", "F", "S"].map((d, i) => (
              <div key={i} className="pb-1 text-center text-[10px] font-medium" style={{ color: "var(--color-ink-muted)" }}>
                {d}
              </div>
            ))}
            {(() => {
              const first = new Date(calYear, calMonth, 1).getDay();
              const daysInMonth = new Date(calYear, calMonth + 1, 0).getDate();
              const todayStr = new Date().toLocaleDateString("en-CA");
              const cells: React.ReactNode[] = [];
              for (let i = 0; i < first; i++) cells.push(<div key={`e${i}`} />);
              for (let day = 1; day <= daysInMonth; day++) {
                const dateStr = `${calYear}-${String(calMonth + 1).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
                const due = calDays.get(day);
                const isToday = dateStr === todayStr;
                cells.push(
                  <div
                    key={day}
                    className="flex min-h-14 flex-col rounded-lg border p-1 sm:min-h-16"
                    style={{
                      borderColor: isToday ? "var(--color-accent)" : "var(--color-paper-3)",
                      backgroundColor: due ? "var(--color-paper-2)" : "transparent",
                    }}
                  >
                    <span
                      className="text-[10px] font-medium tabular-nums"
                      style={{ color: isToday ? "var(--color-accent)" : "var(--color-ink-muted)" }}
                    >
                      {day}
                    </span>
                    <div className="mt-auto flex flex-col gap-0.5">
                      {due?.slice(0, 2).map((s) => (
                        <div
                          key={s.id}
                          className="truncate rounded px-1 text-[9px] font-medium leading-4"
                          style={{ backgroundColor: s.color, color: onColor(s.color) }}
                          title={`${s.company}${s.plan ? ` ${s.plan}` : ""} — ${formatMoney(s.amountCents, s.currency)}`}
                        >
                          {s.company}
                        </div>
                      ))}
                      {due && due.length > 2 && (
                        <span className="px-1 text-[9px]" style={{ color: "var(--color-ink-muted)" }}>
                          +{due.length - 2}
                        </span>
                      )}
                    </div>
                  </div>,
                );
              }
              return cells;
            })()}
          </div>

          {/* This month's renewals */}
          <div className="mt-5">
            <p className="text-xs font-semibold uppercase tracking-wide" style={{ color: "var(--color-ink-muted)" }}>
              Due this month
            </p>
            {calDays.size === 0 ? (
              <p className="mt-2 text-sm" style={{ color: "var(--color-ink-muted)" }}>Nothing renews this month.</p>
            ) : (
              <div className="mt-2 flex flex-col">
                {[...calDays.entries()]
                  .sort(([a], [b]) => a - b)
                  .flatMap(([day, list]) =>
                    list.map((s) => (
                      <div key={`${day}-${s.id}`} className="flex items-center gap-3 border-b py-2 last:border-0" style={{ borderColor: "var(--color-paper-3)" }}>
                        <span className="w-10 shrink-0 text-xs font-semibold tabular-nums" style={{ color: "var(--color-warmth)" }}>
                          {new Date(calYear, calMonth, day).toLocaleDateString("en-US", { month: "short", day: "numeric" })}
                        </span>
                        <div className="h-2 w-2 shrink-0 rounded-full" style={{ backgroundColor: s.color }} aria-hidden />
                        <span className="min-w-0 flex-1 truncate text-sm" style={{ color: "var(--color-ink)" }}>
                          {s.company}{s.plan ? ` · ${s.plan}` : ""}
                        </span>
                        <span className="shrink-0 text-xs tabular-nums" style={{ color: "var(--color-ink-soft)" }}>
                          {formatMoney(s.amountCents, s.currency)}
                        </span>
                      </div>
                    )),
                  )}
              </div>
            )}
          </div>
        </div>
      )}

      {/* ── Cancelled — history preserved, no future renewals ── */}
      {cancelled.length > 0 && (
        <div className="mt-10 border-t pt-5" style={{ borderColor: "var(--color-paper-3)" }}>
          <p className="text-xs font-semibold uppercase tracking-wide" style={{ color: "var(--color-ink-muted)" }}>
            Cancelled · {cancelled.length}
          </p>
          <div className="mt-2 flex flex-col">
            {cancelled.map((s) => {
              const spent = paymentsElapsed(s.startDate, s.cycle, s.cancelledAt ? new Date(s.cancelledAt) : new Date()) * s.amountCents;
              return (
                <div key={s.id} className="flex items-center gap-3 py-2.5" style={{ opacity: 0.75 }}>
                  <div className="h-2 w-2 shrink-0 rounded-full" style={{ backgroundColor: s.color }} aria-hidden />
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm" style={{ color: "var(--color-ink-soft)", textDecoration: "line-through" }}>
                      {s.company}{s.plan ? ` · ${s.plan}` : ""}
                    </p>
                    <p className="text-xs" style={{ color: "var(--color-ink-muted)" }}>
                      {formatMoney(spent, s.currency)} paid in total
                      {s.cancelledAt && ` · ended ${new Date(s.cancelledAt).toLocaleDateString("en-US", { month: "short", year: "numeric" })}`}
                    </p>
                  </div>
                  <button
                    onClick={() => void setCancelled(s.id, false)}
                    className="shrink-0 rounded-full border px-3 py-1 text-[11px] font-medium transition-colors hover:bg-[var(--color-paper-2)]"
                    style={{ borderColor: "var(--color-paper-3)", color: "var(--color-ink-soft)" }}
                  >
                    Resubscribe
                  </button>
                  {confirmDeleteId === s.id ? (
                    <button
                      onClick={() => void remove(s.id)}
                      className="max-w-40 shrink-0 truncate rounded-md px-2 py-1 text-[11px] font-semibold"
                      style={{ backgroundColor: "var(--color-error)", color: "var(--color-paper)" }}
                    >
                      Delete {s.company}?
                    </button>
                  ) : (
                    <button
                      onClick={() => setConfirmDeleteId(s.id)}
                      className="shrink-0 rounded-md p-1.5 transition-colors hover:bg-[var(--color-paper-2)]"
                      style={{ color: "var(--color-ink-muted)" }}
                      aria-label={`Delete ${s.company}`}
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}

        </>
      )}

      {/* ── Tag tabs — one per spending tag that has entries ── */}
      {moneyTab !== "subs" && moneyTab !== "all" && <SpendingLog tag={moneyTab} />}

      {/* ── All tab — everything paid so far, chronological ── */}
      {moneyTab === "all" && (
        <div className="mt-4">
          <div className="flex flex-wrap items-baseline gap-x-8 gap-y-2 border-b pb-5" style={{ borderColor: "var(--color-paper-3)" }}>
            {[...new Set([...totals.byCurrency.map((t) => t.cur), ...expByCur.keys()])].map((cur) => (
              <div key={cur}>
                <p className="text-3xl font-semibold tracking-tight tabular-nums sm:text-4xl" style={{ color: "var(--color-ink)" }}>
                  {formatMoney((totals.byCurrency.find((t) => t.cur === cur)?.spent ?? 0) + (expByCur.get(cur) ?? 0), cur)}
                </p>
                <p className="mt-0.5 text-[11px] font-medium uppercase tracking-[0.14em]" style={{ color: "var(--color-ink-muted)" }}>
                  spent so far — everything{totals.byCurrency.length + expByCur.size > 1 ? ` · ${cur}` : ""}
                </p>
              </div>
            ))}
          </div>
          {allFeed.length === 0 ? (
            <p className="py-16 text-center text-sm" style={{ color: "var(--color-ink-muted)" }}>
              Nothing paid yet — log your first expense or subscription.
            </p>
          ) : (
            allFeed.map((g) => (
              <div key={g.label} className="mt-5">
                <div className="flex items-baseline justify-between">
                  <p className="text-xs font-semibold uppercase tracking-wide" style={{ color: "var(--color-ink-muted)" }}>
                    {g.label}
                  </p>
                  <p className="text-xs tabular-nums" style={{ color: "var(--color-ink-soft)" }}>
                    {[...g.totals.entries()].map(([cur, v]) => formatMoney(v, cur)).join(" + ")}
                  </p>
                </div>
                <div className="mt-1 flex flex-col">
                  {g.items.map((it) => (
                    <div key={it.key} className="flex items-center gap-3 border-b py-2.5 last:border-0" style={{ borderColor: "var(--color-paper-3)" }}>
                      <span className="w-12 shrink-0 text-xs font-medium tabular-nums" style={{ color: "var(--color-ink-muted)" }}>
                        {new Date(it.date + "T00:00:00").toLocaleDateString("en-US", { month: "short", day: "numeric" })}
                      </span>
                      <div className="h-2 w-2 shrink-0 rounded-full" style={{ backgroundColor: it.color }} aria-hidden />
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-sm font-medium" style={{ color: "var(--color-ink)" }}>{it.label}</p>
                        <p className="text-xs" style={{ color: "var(--color-ink-muted)" }}>{it.note}</p>
                      </div>
                      <span className="shrink-0 text-sm font-semibold tabular-nums" style={{ color: "var(--color-ink-soft)" }}>
                        {formatMoney(it.amountCents, it.currency)}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            ))
          )}
        </div>
      )}

      {/* ── + Log sheet — one entry point for subscriptions and expenses ── */}
      {logOpen && (
        <div
          className="fixed inset-0 z-[60] flex items-end justify-center sm:items-center"
          style={{ backgroundColor: "rgba(0,0,0,0.4)" }}
          onClick={tryCloseLog}
        >
          <div
            className="w-full max-w-md rounded-t-2xl border p-5 sm:rounded-2xl"
            style={{ borderColor: "var(--color-paper-3)", backgroundColor: "var(--color-paper)" }}
            onClick={(e) => e.stopPropagation()}
            role="dialog"
            aria-label="Log money"
          >
            <div className="flex items-center justify-between">
              <p className="text-sm font-semibold" style={{ color: "var(--color-ink)" }}>Log</p>
              <button
                onClick={tryCloseLog}
                className="rounded-md p-1 transition-colors hover:bg-[var(--color-paper-2)]"
                style={{ color: "var(--color-ink-muted)" }}
                aria-label="Close"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {/* Discard guard — inline confirm, never window.confirm */}
            {confirmDiscardLog && (
              <div className="mt-3 rounded-xl border p-3" style={{ borderColor: "var(--color-paper-3)", backgroundColor: "var(--color-paper-2)" }}>
                <p className="text-sm font-semibold" style={{ color: "var(--color-ink)" }}>Discard this entry?</p>
                <div className="mt-2.5 flex gap-2">
                  <button
                    onClick={() => setConfirmDiscardLog(false)}
                    className="flex-1 rounded-lg py-2 text-xs font-bold"
                    style={{ backgroundColor: "var(--color-paper)", border: "1px solid var(--color-paper-3)", color: "var(--color-ink)" }}
                  >
                    Keep editing
                  </button>
                  <button
                    onClick={() => { setConfirmDiscardLog(false); setLogOpen(false); }}
                    className="flex-1 rounded-lg py-2 text-xs font-bold"
                    style={{ backgroundColor: "var(--color-error, #b42318)", color: "var(--color-paper)" }}
                  >
                    Discard
                  </button>
                </div>
              </div>
            )}

            <label className="mt-4 block">
              <span className="mb-1 block text-[11px] font-medium uppercase tracking-wide" style={{ color: "var(--color-ink-muted)" }}>
                What is it
              </span>
              <select
                value={logKind}
                onChange={(e) => {
                  const v = e.target.value;
                  setLogKind(v);
                  setExpForm({ ...emptyExpForm(), tag: v === "new-tag" ? "other" : v });
                }}
                className="w-full rounded-lg border px-3 py-2.5 text-sm outline-none"
                style={{ borderColor: "var(--color-paper-3)", backgroundColor: "var(--color-paper-2)", color: "var(--color-ink)" }}
              >
                <option value="sub">Subscription</option>
                {TAGS.map((t) => (
                  <option key={t.id} value={t.id}>{t.label}</option>
                ))}
                {[...new Set(expenses.map((e) => e.tag))].filter((t) => !TAGS.some((d) => d.id === t)).map((t) => (
                  <option key={t} value={t}>{tagMeta(t).label}</option>
                ))}
                <option value="new-tag">New tag…</option>
              </select>
            </label>

            {logKind === "new-tag" && (
              <label className="mt-3 block">
                <span className="mb-1 block text-[11px] font-medium uppercase tracking-wide" style={{ color: "var(--color-ink-muted)" }}>
                  Tag name
                </span>
                <input
                  value={newTagName}
                  onChange={(e) => setNewTagName(e.target.value)}
                  placeholder="e.g. coffee"
                  className="w-full rounded-lg border px-3 py-2.5 text-sm outline-none"
                  style={{ borderColor: "var(--color-paper-3)", backgroundColor: "var(--color-paper-2)", color: "var(--color-ink)" }}
                />
              </label>
            )}

            {logKind === "sub" ? (
              <div className="mt-4">
                <p className="text-sm" style={{ color: "var(--color-ink-muted)" }}>
                  Subscriptions have a billing cycle, color, and reminder — it opens on the Subscriptions tab.
                </p>
                <button
                  onClick={() => {
                    setLogOpen(false);
                    setMoneyTab("subs");
                    setAdding(true);
                    setEditingId(null);
                    setForm(emptyForm());
                    setError(null);
                  }}
                  className="sk-primary mt-3 w-full rounded-full px-6 py-2.5 text-sm font-medium transition-opacity hover:opacity-90"
                  style={{ backgroundColor: "var(--color-ink)", color: "var(--color-paper)" }}
                >
                  Continue
                </button>
              </div>
            ) : (
            <form onSubmit={saveExpense} className="mt-3 grid grid-cols-2 gap-3">
              <label className="col-span-1 block">
                <span className="mb-1 block text-[11px] font-medium uppercase tracking-wide" style={{ color: "var(--color-ink-muted)" }}>
                  Amount
                </span>
                <input
                  type="number"
                  min="0.01"
                  step="0.01"
                  inputMode="decimal"
                  autoFocus
                  value={expForm.amount}
                  onChange={(e) => setExpForm({ ...expForm, amount: e.target.value })}
                  placeholder="24.50"
                  className="w-full rounded-lg border px-3 py-2.5 text-sm outline-none"
                  style={{ borderColor: "var(--color-paper-3)", backgroundColor: "var(--color-paper-2)", color: "var(--color-ink)" }}
                />
              </label>
              <label className="col-span-1 block">
                <span className="mb-1 block text-[11px] font-medium uppercase tracking-wide" style={{ color: "var(--color-ink-muted)" }}>
                  Date
                </span>
                <input
                  type="date"
                  value={expForm.occurredOn}
                  onChange={(e) => setExpForm({ ...expForm, occurredOn: e.target.value })}
                  className="w-full rounded-lg border px-3 py-2.5 text-sm outline-none"
                  style={{ borderColor: "var(--color-paper-3)", backgroundColor: "var(--color-paper-2)", color: "var(--color-ink)" }}
                />
              </label>
              {tagMeta(logKind === "new-tag" ? "other" : logKind).qtyLabel && (
                <label className="col-span-2 block">
                  <span className="mb-1 block text-[11px] font-medium uppercase tracking-wide" style={{ color: "var(--color-ink-muted)" }}>
                    {tagMeta(logKind).qtyLabel}
                  </span>
                  <input
                    type="number"
                    min="0"
                    step="0.01"
                    inputMode="decimal"
                    value={expForm.quantity}
                    onChange={(e) => setExpForm({ ...expForm, quantity: e.target.value })}
                    placeholder="10.4"
                    className="w-full rounded-lg border px-3 py-2.5 text-sm outline-none"
                    style={{ borderColor: "var(--color-paper-3)", backgroundColor: "var(--color-paper-2)", color: "var(--color-ink)" }}
                  />
                </label>
              )}
              <label className="col-span-2 block">
                <span className="mb-1 block text-[11px] font-medium uppercase tracking-wide" style={{ color: "var(--color-ink-muted)" }}>
                  {tagMeta(logKind === "new-tag" ? "other" : logKind).placeLabel ?? "Place (optional)"}
                </span>
                <input
                  value={expForm.place}
                  onChange={(e) => setExpForm({ ...expForm, place: e.target.value })}
                  className="w-full rounded-lg border px-3 py-2.5 text-sm outline-none"
                  style={{ borderColor: "var(--color-paper-3)", backgroundColor: "var(--color-paper-2)", color: "var(--color-ink)" }}
                />
              </label>
              {tagMeta(logKind === "new-tag" ? "other" : logKind).detailLabel && (
                <label className="col-span-2 block">
                  <span className="mb-1 block text-[11px] font-medium uppercase tracking-wide" style={{ color: "var(--color-ink-muted)" }}>
                    {tagMeta(logKind).detailLabel}
                  </span>
                  <input
                    value={expForm.detail}
                    onChange={(e) => setExpForm({ ...expForm, detail: e.target.value })}
                    className="w-full rounded-lg border px-3 py-2.5 text-sm outline-none"
                    style={{ borderColor: "var(--color-paper-3)", backgroundColor: "var(--color-paper-2)", color: "var(--color-ink)" }}
                  />
                </label>
              )}
              {tagMeta(logKind === "new-tag" ? "other" : logKind).photo && (
                <div className="col-span-2">
                  <input
                    id="log-photo"
                    type="file"
                    accept="image/*"
                    className="hidden"
                    onChange={async (e) => {
                      const f = e.target.files?.[0];
                      if (!f) return;
                      setPhotoBusy(true);
                      try {
                        const { b64, dataUrl } = await compressPhoto(f);
                        setExpForm({ ...expForm, photoB64: b64, photoMime: "image/jpeg", photoUrl: dataUrl });
                      } finally {
                        setPhotoBusy(false);
                      }
                    }}
                  />
                  <label
                    htmlFor="log-photo"
                    className="flex cursor-pointer items-center justify-center gap-2 rounded-lg border border-dashed px-3 py-3 text-xs font-medium transition-colors hover:bg-[var(--color-paper-2)]"
                    style={{ borderColor: "var(--color-paper-3)", color: "var(--color-ink-muted)" }}
                  >
                    {photoBusy ? <Loader2 className="h-4 w-4 animate-spin" /> : <ImagePlus className="h-4 w-4" />}
                    {expForm.photoUrl ? "Photo added — tap to replace" : "Add a photo"}
                  </label>
                  {expForm.photoUrl && (
                    // eslint-disable-next-line @next/next/no-img-element -- data-URL preview of a user file
                    <img src={expForm.photoUrl} alt="Attached" className="mt-2 h-20 rounded-lg object-cover" />
                  )}
                </div>
              )}
              {expError && <p className="col-span-2 text-sm" style={{ color: "var(--color-error)" }}>{expError}</p>}
              <button
                type="submit"
                disabled={expBusy}
                className="sk-primary col-span-2 mt-1 inline-flex items-center justify-center gap-2 rounded-full px-6 py-2.5 text-sm font-medium transition-opacity hover:opacity-90 disabled:opacity-50"
                style={{ backgroundColor: "var(--color-ink)", color: "var(--color-paper)" }}
              >
                {expBusy ? <Loader2 className="h-4 w-4 animate-spin" /> : "Save"}
              </button>
            </form>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
