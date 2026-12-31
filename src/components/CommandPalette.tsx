"use client";
import { useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { GlyphIcon, Icon } from "@/components/Icon";

type R = { kind: string; icon: string; title: string; sub: string; href: string; keys?: string };
type Page = { href: string; label: string; icon: string };
/** Shortcuts into a part of a page. The pages themselves come from the menu of the signed-in role (`pages`), so the two cannot drift apart. `keys`: other words people type for it. */
const ACTIONS: R[] = [
  { kind: "action", icon: "⚡", title: "المناديب اليوم", sub: "من يعمل ومن تأخّر", href: "/visits", keys: "فريقي حضور" },
  { kind: "action", icon: "📋", title: "سجل الزيارات", sub: "فلاتر وجودة وتنبيهات", href: "/visits?tab=visits", keys: "جميع الزيارات كل" },
  { kind: "action", icon: "🧭", title: "مطابقة الزيارات بالخطة", sub: "الالتزام بالخطة من ربط كل زيارة ببندها", href: "/visits?tab=match", keys: "التزام خطط مطابقه" },
  { kind: "action", icon: "📊", title: "تقرير زيارات", sub: "PDF أو Excel", href: "/visits?tab=reports" },
  { kind: "action", icon: "📈", title: "تحليلات الزيارات", sub: "ترتيب المناديب والمنتجات", href: "/visits?tab=insights" },
  { kind: "action", icon: "💰", title: "الأهداف", sub: "الهدف السنوي والشهري ونسخه", href: "/sales?tab=goals", keys: "تارجت هدف target" },
  { kind: "action", icon: "📄", title: "تقرير العينات", sub: "هل تحولت العينة إلى طلب", href: "/sales?tab=doctors&view=samples", keys: "عينة عينات sample" },
  { kind: "action", icon: "🗓️", title: "تجهيز الشهر", sub: "خطة الشهر القادم", href: "/plans?tab=month", keys: "خطط شهر" },
  { kind: "action", icon: "🖋️", title: "طلبات التوقيع", sub: "مكتبة المستندات", href: "/library?view=signreq" },
  { kind: "action", icon: "🧭", title: "مخطط العمل", sub: "تقويم الفريق", href: "/calendar", keys: "تقويم" },
  { kind: "action", icon: "📄", title: "التقرير الشهري للمندوب", sub: "طباعة أو تحميل PDF", href: "/reports/monthly" },
];
/** Other words for a page of the menu. */
const PAGE_KEYS: Record<string, string> = { "/admin/team": "فريقي الفريق المناديب اليوم", "/work": "قرارات مهام مهمة طلبات", "/plans": "خطط خطة", "/admin/reps": "مندوب المناديب ملف", "/admin/followup": "المتابعة أسبوع", "/doctors": "طبيب دكتور عيادة", "/sales": "مبيعات بيع" };
const GROUP: Record<string, string> = { page: "صفحات", action: "اختصارات", doctor: "أطباء", rep: "مناديب", product: "منتجات", file: "ملفات" };

/** ⌘K / Ctrl+K anywhere: jump to any page, doctor, rep, product or document. */
export default function CommandPalette({ pages = [] }: { pages?: Page[] }) {
  const router = useRouter();
  const [open, setOpen] = useState(false); const [q, setQ] = useState(""); const [res, setRes] = useState<R[]>([]); const [i, setI] = useState(0); const [busy, setBusy] = useState(false);
  const input = useRef<HTMLInputElement>(null); const t = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => {
    const k = (e: KeyboardEvent) => { if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") { e.preventDefault(); setOpen(o => !o); } if (e.key === "Escape") setOpen(false); };
    const ev = () => setOpen(true);
    window.addEventListener("keydown", k); window.addEventListener("open-command-palette", ev);
    return () => { window.removeEventListener("keydown", k); window.removeEventListener("open-command-palette", ev); };
  }, []);
  useEffect(() => { if (open) { setQ(""); setRes([]); setI(0); setTimeout(() => input.current?.focus(), 30); } }, [open]);
  useEffect(() => {
    if (t.current) clearTimeout(t.current);
    if (q.trim().length < 2) { setRes([]); return; }
    // a slower answer to an older query never replaces the newer one
    const stop = new AbortController();
    t.current = setTimeout(async () => { setBusy(true); const j = await fetch(`/api/admin/search?q=${encodeURIComponent(q.trim())}`, { signal: stop.signal }).then(r => r.json()).catch(() => null); if (stop.signal.aborted) return; setRes(j?.results || []); setBusy(false); setI(0); }, 180);
    return () => stop.abort();
  }, [q]);
  const list = useMemo(() => {
    const s = q.trim().toLowerCase();
    const all: R[] = [...pages.map(p => ({ kind: "page", icon: p.icon, title: p.label, sub: "", href: p.href, keys: PAGE_KEYS[p.href] })), ...ACTIONS];
    const hit = all.filter(a => !s || `${a.title} ${a.sub} ${a.keys ?? ""}`.toLowerCase().includes(s));
    return [...hit.filter(a => a.kind === "page").slice(0, s ? 5 : 99), ...(s ? res : []), ...hit.filter(a => a.kind === "action").slice(0, s ? 4 : 99)];
  }, [q, res, pages]);
  const go = (r?: R) => { if (!r) return; setOpen(false); router.push(r.href); };
  if (!open) return null;
  const mac = /Mac|iPhone|iPad/.test(navigator.platform);
  let last = "";
  return <div className="fixed inset-0 z-[90] flex items-start justify-center bg-slate-950/40 p-4 pt-[12vh] backdrop-blur-sm" onClick={() => setOpen(false)} dir="rtl">
    <div onClick={e => e.stopPropagation()} className="w-full max-w-xl overflow-hidden rounded-3xl bg-[var(--surface)] shadow-2xl ring-1 ring-[var(--border)]" style={{ animation: "cp-in .16s cubic-bezier(.2,.8,.2,1)" }}>
      <style>{`@keyframes cp-in{from{opacity:0;transform:translateY(-8px) scale(.98)}to{opacity:1;transform:none}}`}</style>
      <div className="flex items-center gap-3 border-b border-[var(--border)] px-4">
        <span className="text-[var(--muted)]"><Icon name="search" size={22} /></span>
        <input ref={input} value={q} onChange={e => setQ(e.target.value)} onKeyDown={e => { if (e.key === "ArrowDown") { e.preventDefault(); setI(x => Math.min(list.length - 1, x + 1)); } if (e.key === "ArrowUp") { e.preventDefault(); setI(x => Math.max(0, x - 1)); } if (e.key === "Enter") go(list[i]); }}
          placeholder="ابحث عن طبيب أو مندوب أو منتج أو ملف… أو اكتب ما تريد القيام به" className="h-14 flex-1 !border-0 bg-transparent text-base !shadow-none !outline-none !ring-0" />
        {busy ? <span className="h-4 w-4 animate-spin rounded-full border-2 border-[var(--accent-strong)] border-t-transparent" /> : <kbd className="rounded-md border border-[var(--border)] px-1.5 text-[10px] text-[var(--muted)]">Esc</kbd>}
      </div>
      <div className="max-h-[56vh] overflow-auto p-2">
        {list.map((r, k) => { const head = GROUP[r.kind] !== last ? (last = GROUP[r.kind]) : null; return <div key={`${r.kind}${r.href}${k}`}>
          {head && <div className="px-3 pb-1 pt-2 text-[11px] font-medium text-[var(--muted)]">{head}</div>}
          <button onMouseEnter={() => setI(k)} onClick={() => go(r)} className={`relative flex w-full items-center gap-3 rounded-2xl px-3 py-2.5 text-right transition ${i === k ? "bg-[var(--accent-soft)]" : ""}`}>
            {r.kind === "page" ? <span className="flex h-[38px] w-[38px] shrink-0 items-center justify-center rounded-xl bg-[var(--surface-2)] text-[var(--ink-soft)]"><Icon name={r.icon} size={19} /></span> : <GlyphIcon g={r.icon} chip size={19} box={38} className={i === k ? "es-chip-on" : ""} />}
            <span className="min-w-0 flex-1"><span className="block truncate text-sm font-semibold text-[var(--ink)]" dir="auto">{r.title}</span><span className="block truncate text-[11px] text-[var(--muted)]">{r.sub}</span></span>
            {i === k && <><kbd className="rounded-md border border-[var(--border)] bg-[var(--surface)] px-1.5 text-[10px] text-[var(--muted)]">Enter</kbd><span className="absolute inset-y-2.5 right-0 w-[3px] rounded-full bg-[var(--accent)]" /></>}
          </button>
        </div>; })}
        {q.trim().length >= 2 && !busy && !list.length && <div role="status" className="px-3 py-2 text-xs text-[var(--muted)]">لا توجد نتائج لـ «{q}» — جرّب اسمًا آخر</div>}
      </div>
      <div className="flex items-center justify-between border-t border-[var(--border)] bg-[var(--surface-2)] px-4 py-2 text-[10px] text-[var(--muted)]"><span>↑↓ للتنقل · ↵ للفتح</span><span>{mac ? "⌘K" : "Ctrl+K"} من أي صفحة</span></div>
    </div>
  </div>;
}
