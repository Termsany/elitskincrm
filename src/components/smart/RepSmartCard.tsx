"use client";
import { num } from "@/lib/fmt";
import Link from "next/link";
import { useEffect, useState } from "react";
import { Icon } from "@/components/Icon";
import { useToast } from "@/components/Toast";
import type { Pace, ReorderDue } from "@/lib/smart";
import { PACE_COLOR, paceStatus } from "@/lib/pace-rules";
import { TONE } from "@/components/ui";

type R = ReorderDue & { my_last_visit: string | null; visited_since_order: boolean };
type D = { today: string; reorder: R[]; hiddenCount: number; pace: Pace | null; nextWeek: { start: string; plan: { id: string; status: string } | null } };
const dm = (d: string) => `${Number(d.slice(8, 10))}/${Number(d.slice(5, 7))}`;
const ago = (today: string, d: string) => { const n = Math.round((Date.parse(`${today}T00:00:00Z`) - Date.parse(`${d}T00:00:00Z`)) / 864e5); return n <= 0 ? "اليوم" : n === 1 ? "أمس" : `من ${n} يوم`; };
const when = (n: number) => n < 0 ? `متأخر ${-n} يوم` : n === 0 ? "اليوم" : n === 1 ? "غدًا" : `بعد ${n} يوم`;
const COLLAPSE = "es-smart-collapsed";
const pretty = (s: string) => s.replace(/\s*\(.*?\)\s*/g, " ").replace(/\s+/g, " ").trim().toLowerCase().replace(/\b\w/g, c => c.toUpperCase());

/** Rep home: what deserves attention today — clinics due to reorder (visit, snooze, or "not mine"), pace to target, next week's plan. */
export default function RepSmartCard({ hidePace = false, hidePlan = false }: { hidePace?: boolean; hidePlan?: boolean } = {}) {
  const toast = useToast();
  const [d, setD] = useState<D | null>(null); const [busy, setBusy] = useState(false);
  const [menu, setMenu] = useState<string | null>(null); const [docsFor, setDocsFor] = useState<string | null>(null);
  const [gone, setGone] = useState<string[]>([]); const [undo, setUndo] = useState<{ kind: string; ref: string; label: string } | null>(null);
  const [collapsed, setCollapsed] = useState(false);
  const load = () => fetch("/api/smart", { cache: "no-store" }).then(r => r.ok ? r.json() : null).then(j => j && setD(j)).catch(() => null);
  useEffect(() => { void load(); try { setCollapsed(localStorage.getItem(COLLAPSE) === new Date().toDateString()); } catch { /* private mode */ } }, []);
  useEffect(() => { if (!undo) return; const t = setTimeout(() => setUndo(null), 6000); return () => clearTimeout(t); }, [undo]);
  if (!d) return null;

  const p = hidePace ? null : d.pace, wd = new Date(`${d.today}T12:00:00Z`).getUTCDay();
  const showPlan = !hidePlan && !d.nextWeek.plan && wd >= 3 && wd <= 6;
  const reorder = d.reorder.filter(r => !gone.includes(`reorder:${r.clinic_id}`));
  const urgent = reorder.filter(r => !r.visited_since_order).length;
  if (!reorder.length && !(p && p.target) && !showPlan && (hidePlan || d.nextWeek.plan?.status !== "draft") && !undo) return null;

  function toggleCollapse() { const v = !collapsed; setCollapsed(v); try { if (v) localStorage.setItem(COLLAPSE, new Date().toDateString()); else localStorage.removeItem(COLLAPSE); } catch { /* ignore */ } }
  async function dismiss(kind: string, ref: string, days: number, reason: string, label: string) {
    setMenu(null); setGone(g => [...g, `${kind}:${ref}`]);
    const r = await fetch("/api/smart/dismiss", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ kind, ref, days, reason }) });
    if (!r.ok) { setGone(g => g.filter(x => x !== `${kind}:${ref}`)); toast("تعذر الحفظ", "error"); return; }
    setUndo({ kind, ref, label });
  }
  async function restore() {
    if (!undo) return; const u = undo; setUndo(null);
    await fetch("/api/smart/dismiss", { method: "DELETE", headers: { "content-type": "application/json" }, body: JSON.stringify({ kind: u.kind, ref: u.ref }) });
    setGone(g => g.filter(x => x !== `${u.kind}:${u.ref}`));
  }
  async function draft() {
    setBusy(true); const r = await fetch("/api/plans/auto", { method: "POST" }); const j = await r.json().catch(() => null); setBusy(false);
    const c = j?.created?.[0];
    if (c) { toast(`تم تجهيز مسودة ${c.visits} زيارة`, "success"); location.href = `/plans?planId=${c.plan_id}`; }
    else toast(j?.skipped?.[0]?.why || j?.error || "تعذر تجهيز الخطة", "error");
  }
  const pct = p?.pct ?? null, tone = PACE_COLOR[paceStatus(pct)];

  const menuBtn = (id: string) => <button type="button" onClick={() => { setMenu(menu === id ? null : id); setDocsFor(null); }} aria-label="خيارات" aria-expanded={menu === id}
    className={`es-iconbtn es-iconbtn-sm shrink-0 ${menu === id ? "!bg-[var(--accent)] !text-[var(--accent-ink)]" : "!bg-[var(--surface)]"}`}><Icon name="dots" size={16} /></button>;
  const actions = (id: string, items: Array<[string, string, () => void]>) => menu === id && <div className="es-pop mt-2 flex flex-wrap gap-1.5">
    {items.map(([ic, l, f]) => <button key={l} type="button" onClick={f} className="inline-flex items-center gap-1 rounded-full bg-[var(--surface)] px-3 py-1.5 text-[11.5px] font-medium text-[var(--ink)] transition hover:bg-[var(--surface-3)]"><Icon name={ic} size={13} />{l}</button>)}</div>;

  return <section className="es-card es-card-in !p-0" aria-label="اقتراحات اليوم">
    <button type="button" onClick={toggleCollapse} aria-expanded={!collapsed} className="flex w-full items-center gap-2 p-4 text-right">
      <Icon name="sparkle" size={18} className="text-[var(--accent-text)]" /><h2 className="es-card-title">اقتراحات اليوم</h2>
      {urgent > 0 && <span className="rounded-full bg-[var(--accent)] px-2 py-0.5 text-[11px] font-semibold text-[var(--accent-ink)]">{urgent}</span>}
      <span className="mr-auto flex items-center gap-1 text-[11px] font-medium text-[var(--muted)]">{collapsed ? "عرض" : "تصغير"}<Icon name="chevron" size={14} className={collapsed ? "" : "rotate-180"} /></span>
    </button>

    {!collapsed && <div className="space-y-3 px-4 pb-4">
      {undo && <div className="es-pop flex items-center justify-between gap-2 rounded-xl bg-[var(--ink)] px-3 py-2 text-[12px] text-[var(--surface)]"><span>تم إخفاء «{undo.label}»</span><button type="button" onClick={() => void restore()} className="rounded-lg bg-[var(--surface)]/20 px-2.5 py-1 font-semibold">تراجع</button></div>}

      {p && p.target > 0 && <div className="rounded-2xl bg-[var(--surface-2)] p-3">
        <div className="flex flex-wrap items-baseline justify-between gap-2 text-sm"><b className="font-semibold text-[var(--ink)]">هدفك هذا الشهر</b><span className="text-[12px] text-[var(--muted)]">حقّقت {num(p.mtd)} من {num(p.target)} ر.س</span></div>
        <div className="mt-2 h-2.5 overflow-hidden rounded-full bg-[var(--surface-3)]"><div className="h-full rounded-full transition-all duration-1000" style={{ width: `${Math.min(100, p.mtd / p.target * 100)}%`, background: tone }} /></div>
        <div className="mt-1.5 text-[12px] font-medium" style={{ color: tone }}>{pct === null ? "" : pct >= 100 ? `بهذه الوتيرة ستتجاوز الهدف: المتوقع ${num(p.projected)} ر.س (${pct}%)` : `بهذه الوتيرة ستُنهي الشهر عند ${num(p.projected)} ر.س (${pct}%)${reorder.length ? "، والعيادات أدناه أسرع طريق" : ""}`}</div>
      </div>}

      {reorder.length > 0 && <div>
        <div className="mb-1.5 flex items-center justify-between text-xs font-medium text-[var(--muted)]"><span>عيادات اقترب موعد طلبها</span><span className="font-normal">بحسب نمط طلبها</span></div>
        <ul className="space-y-1.5">{reorder.slice(0, 5).map(r => { const id = `r-${r.clinic_id}`, docs = r.doctors, name = r.branches?.length === 1 ? r.branches[0] : r.clinic_name;
          return <li key={r.clinic_id} className={`es-card-in rounded-2xl p-2.5 transition ${r.visited_since_order ? "bg-[var(--accent-soft)]" : "bg-[var(--surface-2)]"}`}>
            <div className="flex items-center gap-2">
              <span className={`inline-flex shrink-0 items-center gap-1 rounded-lg px-2 py-1 text-[11px] font-medium ${r.visited_since_order ? "bg-[var(--surface)] text-[var(--accent-text)]" : r.days_to < 0 ? TONE.bad : r.days_to <= 2 ? TONE.warn : "bg-[var(--surface)] text-[var(--ink-soft)]"}`}>{r.visited_since_order ? <><Icon name="check" size={12} />زرتها</> : when(r.days_to)}</span>
              <div className="min-w-0 flex-1">
                <b className="block truncate text-sm font-semibold text-[var(--ink)]" dir="auto">{name}</b>
                <span className="block truncate text-[11px] text-[var(--muted)]">{r.visited_since_order && r.my_last_visit ? `زرتها ${ago(d.today, r.my_last_visit)}، بانتظار الطلب · ` : ""}تطلب كل {r.usual_gap} يوم · آخر طلب {dm(r.last)}{r.top[0] ? ` · ${pretty(r.top[0])}` : ""}</span>
              </div>
              {docs.length === 1 ? <Link href={`/visits/new?doctorId=${docs[0].id}`} className="shrink-0 rounded-xl bg-[var(--accent)] px-3 py-2 text-[11.5px] font-semibold text-[var(--accent-ink)]">زيارة</Link>
                : docs.length > 1 ? <button type="button" onClick={() => { setDocsFor(docsFor === id ? null : id); setMenu(null); }} aria-expanded={docsFor === id} className="inline-flex shrink-0 items-center gap-1 rounded-xl bg-[var(--accent)] px-3 py-2 text-[11.5px] font-semibold text-[var(--accent-ink)]">زيارة<Icon name="chevron" size={13} className={docsFor === id ? "rotate-180" : ""} /></button>
                : <span className="shrink-0 rounded-xl bg-[var(--surface)] px-2.5 py-2 text-[10.5px] text-[var(--muted)]" title="هذا العميل غير مرتبط بفرع به أطباء">لا يوجد أطباء</span>}
              {menuBtn(id)}
            </div>
            {docsFor === id && <div className="es-pop mt-2 flex flex-wrap gap-1.5">{docs.map(x => <Link key={x.id} href={`/visits/new?doctorId=${x.id}`} className="rounded-full bg-[var(--surface)] px-3 py-1.5 text-[11.5px] font-medium text-[var(--ink)] hover:bg-[var(--accent)] hover:text-[var(--accent-ink)]" dir="auto">{x.name}{x.classification ? ` · ${x.classification}` : ""}</Link>)}</div>}
            {actions(id, [
              ["check", "زرتها أو تواصلت معهم", () => void dismiss("reorder", r.clinic_id, Math.max(7, Math.round(r.usual_gap / 2)), "visited", name)],
              ["clock", "ذكّرني بعد 3 أيام", () => void dismiss("reorder", r.clinic_id, 3, "later", name)],
              ["x", "لا أتابعها", () => void dismiss("reorder", r.clinic_id, 60, "not_mine", name)],
            ])}
          </li>; })}</ul>
        {reorder.length > 5 && <div className="mt-1 text-center text-[11px] text-[var(--muted)]">+ {reorder.length - 5} أخرى بعد إنهاء هذه</div>}
      </div>}


      {showPlan && <button type="button" disabled={busy} onClick={() => void draft()} className="es-btn-accent w-full disabled:opacity-60">
        <Icon name="calendar" size={18} />{busy ? "جارٍ التجهيز…" : "جهّز لي خطة الأسبوع القادم"}</button>}
      {!hidePlan && d.nextWeek.plan?.status === "draft" && <Link href={`/plans?planId=${d.nextWeek.plan.id}`} className="es-btn-soft w-full"><Icon name="calendar" size={18} />مسودة خطة الأسبوع القادم جاهزة، راجعها وأرسلها</Link>}
      {d.hiddenCount > 0 && <div className="text-center text-[10.5px] text-[var(--muted)]">{d.hiddenCount} اقتراح مخفي، تعود تلقائيًا في موعدها</div>}
    </div>}
  </section>;
}
