"use client";
import { useEffect, useId, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useRouter } from "next/navigation";
import { Icon } from "@/components/Icon";
import { useToast } from "@/components/Toast";
import { markReadLocally, patchBell, refreshBell, useBell } from "@/components/notifications/bell-store";
import type { FeedRow, LiveCard } from "@/lib/notifications/feed";

type Tab = "action" | "updates";
const TONE: Record<LiveCard["tone"], string> = { red: "bg-[var(--danger)] text-white", amber: "bg-amber-500 text-white", teal: "bg-[var(--accent)] text-[var(--accent-ink)]" };
const ago = new Intl.RelativeTimeFormat("ar-u-nu-latn", { numeric: "auto" });
function rel(iso: string) {
  const min = Math.round((Date.parse(iso) - Date.now()) / 60000);
  if (Math.abs(min) < 60) return ago.format(min, "minute");
  if (Math.abs(min) < 1440) return ago.format(Math.round(min / 60), "hour");
  return ago.format(Math.round(min / 1440), "day");
}

/**
 * The notifications bell. Every mounted bell shares one feed (bell-store), so the page polls once.
 * «تحتاج إجراءك»: live cards and the rows that wait for the reader; «التحديثات»: the last 30 days, read ones included.
 * Approvals are never done from here: a row opens the plan, expense or request itself.
 */
export default function NotificationsBell({ variant }: { variant: "bar" | "mobile" }) {
  const router = useRouter();
  const toast = useToast();
  const { feed, error } = useBell();
  const [open, setOpen] = useState(false);
  const [tab, setTab] = useState<Tab>("action");
  const [busy, setBusy] = useState("");
  const wrap = useRef<HTMLDivElement>(null), panel = useRef<HTMLDivElement>(null), button = useRef<HTMLButtonElement>(null);
  const tabRefs = useRef<Record<Tab, HTMLButtonElement | null>>({ action: null, updates: null });
  const id = useId(), headingId = `${id}-title`, panelId = `${id}-panel`;

  const badge = feed?.badge ?? 0, unreadUpdates = feed?.counts.updates ?? 0, actionCount = feed?.counts.action ?? 0;

  const close = (focusBell = true) => { setOpen(false); if (focusBell) button.current?.focus(); };
  function toggle() {
    if (open) { close(false); return; }
    const next: Tab = actionCount || !unreadUpdates ? "action" : "updates";
    setTab(next); setOpen(true);
    // opening the bell counts everything in it as seen: the badge clears, the items stay until dealt with
    void patchBell({ seen: true });
  }

  useEffect(() => {
    if (!open) return;
    tabRefs.current[tab]?.focus();
    const away = (e: MouseEvent) => { const t = e.target as Node; if (!wrap.current?.contains(t) && !panel.current?.contains(t)) close(false); };
    const key = (e: KeyboardEvent) => { if (e.key === "Escape") { e.preventDefault(); close(); } };
    document.addEventListener("mousedown", away); document.addEventListener("keydown", key);
    return () => { document.removeEventListener("mousedown", away); document.removeEventListener("keydown", key); };
  }, [open]); // eslint-disable-line react-hooks/exhaustive-deps

  function go(href: string, row?: FeedRow) {
    close(false);
    if (row && !row.read) {
      markReadLocally(row.id);
      void patchBell({ id: row.id }).then(ok => { if (!ok) toast("تعذّر تعليم الإشعار كمقروء", "error"); });
    }
    router.push(href);
  }
  async function snooze(row: FeedRow) {
    setBusy(row.id);
    const ok = await patchBell({ snooze: row.id, days: 1 });
    setBusy("");
    toast(ok ? "سيعود الإشعار غدًا الساعة 8:00 صباحًا" : "تعذّر تأجيل الإشعار", ok ? "success" : "error");
  }
  async function markAll() {
    setBusy("all");
    const ok = await patchBell({ all: true });
    setBusy("");
    if (!ok) toast("تعذّر تعليم التحديثات كمقروءة", "error");
  }
  function onTabKey(e: React.KeyboardEvent) {
    if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
    const next: Tab = tab === "action" ? "updates" : "action";
    setTab(next); tabRefs.current[next]?.focus();
  }

  const row = (r: FeedRow, snoozable: boolean) => <li key={r.id} className="es-bellrow">
    <span className="es-ibox" aria-hidden><Icon name={r.icon} size={18} /></span>
    <button type="button" onClick={() => go(r.href, r)} className="min-w-0 flex-1 text-right">
      <span className="flex items-center gap-2">
        <span className={`truncate text-[13.5px] ${r.read ? "font-medium text-[var(--ink-soft)]" : "font-semibold text-[var(--ink)]"}`}>{r.title}</span>
        {!r.read && <span className="h-2 w-2 shrink-0 rounded-full bg-[var(--accent-strong)]"><span className="sr-only">غير مقروء</span></span>}
      </span>
      <span className="mt-0.5 line-clamp-2 whitespace-pre-line text-[12.5px] leading-5 text-[var(--ink-soft)]" dir="auto">{r.message}</span>
      <time dateTime={r.at} className="mt-1 block text-[11px] text-[var(--muted)]">{rel(r.at)}</time>
    </button>
    {snoozable && <button type="button" disabled={busy === r.id} onClick={() => void snooze(r)} className="es-iconbtn disabled:opacity-60"
      aria-label={`ذكّرني غدًا: ${r.title}`} title="ذكّرني غدًا الساعة 8:00 صباحًا"><Icon name="clock" size={18} /></button>}
  </li>;

  const card = (c: LiveCard) => <li key={c.key} className="rounded-[18px] bg-[var(--surface-2)] p-1.5">
    <button type="button" onClick={() => go(c.href)} className="flex w-full items-center gap-3 rounded-[14px] p-2 text-right hover:bg-[var(--surface-3)]">
      <span className={`flex h-9 min-w-9 items-center justify-center rounded-full px-2 text-[13px] font-bold ${TONE[c.tone]}`}>{c.count}</span>
      <span className="min-w-0 flex-1 text-[13.5px] font-semibold leading-5">{c.text}</span>
      <Icon name={c.icon} size={18} />
    </button>
    {c.rows.length > 0 && <ul className="mt-1 space-y-0.5">{c.rows.slice(0, 3).map(r => <li key={r.id}>
      <button type="button" onClick={() => go(r.href, r)} className="block w-full truncate rounded-[12px] px-3 py-2 text-right text-[12.5px] text-[var(--ink-soft)] hover:bg-[var(--surface-3)]" dir="auto">{r.message}</button>
    </li>)}</ul>}
  </li>;

  const tabs: Array<[Tab, string, number]> = [["action", "تحتاج إجراءك", actionCount], ["updates", "التحديثات", unreadUpdates]];
  const body = !feed
    ? <div className="p-8 text-center text-sm text-[var(--muted)]">{error
      ? <><p>تعذّر تحميل الإشعارات</p><button type="button" onClick={() => void refreshBell()} className="es-btn-soft mt-3">إعادة المحاولة</button></>
      : "جارٍ التحميل…"}</div>
    : tab === "action"
      ? (feed.live.length || feed.action.length
        ? <ul className="space-y-1.5 p-2">{feed.live.map(card)}{feed.action.map(r => row(r, true))}</ul>
        : <p className="p-8 text-center text-sm text-[var(--muted)]">لا يوجد ما يحتاج إلى إجرائك</p>)
      : (feed.updates.length
        ? <ul className="space-y-0.5 p-2">{feed.updates.map(r => row(r, false))}</ul>
        : <p className="p-8 text-center text-sm text-[var(--muted)]">لا توجد تحديثات خلال آخر 30 يومًا</p>);

  const sheet = <div ref={panel} id={panelId} role="dialog" aria-labelledby={headingId} dir="rtl"
    className={`es-bellpanel ${variant === "mobile" ? "fixed inset-x-3 top-[calc(env(safe-area-inset-top)+72px)] max-h-[calc(100dvh-env(safe-area-inset-top)-170px)]" : "absolute left-0 top-[calc(100%+8px)] max-h-[min(640px,calc(100vh-110px))] w-[400px]"}`}>
    <div className="flex items-center justify-between gap-2 px-4 pb-2 pt-4">
      <h2 id={headingId} className="text-[15px] font-semibold">الإشعارات</h2>
      {tab === "updates" && unreadUpdates > 0 && <button type="button" disabled={busy === "all"} onClick={() => void markAll()} className="rounded-[10px] px-2 py-1.5 text-[12.5px] font-medium text-[var(--accent-text)] hover:bg-[var(--surface-2)] disabled:opacity-60">تعليم الكل كمقروء</button>}
    </div>
    <div role="tablist" aria-label="أقسام الإشعارات" className="es-tabs px-3 pb-2" onKeyDown={onTabKey}>
      {tabs.map(([t, label, n]) => <button key={t} ref={el => { tabRefs.current[t] = el; }} type="button" role="tab" id={`${id}-${t}`} aria-selected={tab === t} aria-controls={`${id}-body`}
        tabIndex={tab === t ? 0 : -1} onClick={() => setTab(t)} className="es-tabpill flex-1 justify-center">
        {label}{n > 0 && <span className="es-bellcount">{n > 99 ? "99+" : n}</span>}
      </button>)}
    </div>
    <div id={`${id}-body`} role="tabpanel" aria-labelledby={`${id}-${tab}`} className="min-h-0 flex-1 overflow-y-auto border-t border-[var(--border)]">{body}</div>
  </div>;

  const label = `الإشعارات${badge ? `، ${badge} جديد` : ""}${actionCount ? `، ${actionCount} تحتاج إجراءك` : ""}`;
  return <div ref={wrap} className="relative">
    <button ref={button} type="button" onClick={toggle} aria-label={label} title="الإشعارات" aria-haspopup="dialog" aria-expanded={open} aria-controls={open ? panelId : undefined}
      className={`es-iconbtn relative h-11 w-11 rounded-[14px] ${badge > 0 ? "es-bell-ring text-[var(--ink)]" : "es-bell-idle"}`}>
      <Icon name="bell" size={22} />
      {badge > 0
        ? <span key={badge} aria-hidden className="es-badge-pop absolute -right-1.5 -top-1.5 flex h-[22px] min-w-[22px] items-center justify-center rounded-full border-2 border-[var(--page)] bg-[var(--danger)] px-1 text-[10.5px] font-bold text-white">{badge > 99 ? "99+" : badge}</span>
        : unreadUpdates > 0 ? <span aria-hidden className="absolute right-2 top-2 h-2.5 w-2.5 rounded-full border-2 border-[var(--surface-2)] bg-[var(--accent-strong)]" /> : null}
    </button>
    {open && (variant === "mobile" ? createPortal(sheet, document.body) : sheet)}
  </div>;
}
