"use client";
import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import Link from "next/link";
import { Icon } from "@/components/Icon";
import { useToast } from "@/components/Toast";
import { useUndo } from "@/components/UndoToast";
import { startActions, type Action, type ActionIn } from "@/lib/dash-health";

/** Motion of the start cards and the quick button (the home page puts it in its <style>). */
export const DASH_STYLE = `
@keyframes dp-pop{0%{transform:scale(.6);opacity:0}70%{transform:scale(1.12)}100%{transform:scale(1);opacity:1}}
@keyframes dp-spark{0%{transform:scale(0) translate(0,0);opacity:1}100%{transform:scale(1) translate(var(--x),var(--y));opacity:0}}
.dp-cta{transition:transform .2s cubic-bezier(.2,.8,.2,1),box-shadow .2s}.dp-cta:hover{transform:translateY(-2px)}.dp-cta:active{transform:scale(.96)}
.dp-fab-item{animation:dp-pop .35s cubic-bezier(.2,.8,.2,1) both}
@media (prefers-reduced-motion:reduce){.dp-fab-item{animation:none}.dp-cta{transition:none}}
`;

/** Icon colour of an action card by its tone. */
const ACTION_INK = { red: "var(--danger)", amber: "var(--warn)", blue: "var(--accent-text)" } as const;

/** "ابدأ من هنا": the top actions (real data), each with one big colored button, then the insights passed as children. */
export function StartHere({ input, today, onDone, children }: { input: ActionIn; today: string; onDone: () => void; children?: React.ReactNode }) {
  const toast = useToast(); const undo = useUndo();
  const [snoozed, setSnoozed] = useState<string[]>([]); const [busy, setBusy] = useState(""); const [burst, setBurst] = useState("");
  useEffect(() => { fetch("/api/me/dash-snooze", { cache: "no-store" }).then(r => r.ok ? r.json() : null).then(j => j && setSnoozed(j.ids || [])).catch(() => {}); }, [today]);
  const all = startActions(input); const list = all.filter(a => !snoozed.includes(a.id));
  const save = (ids: string[]) => { setSnoozed(ids); void fetch("/api/me/dash-snooze", { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ ids }) }).catch(() => {}); };
  const snooze = (id: string) => { const prev = snoozed; save([...snoozed, id]); undo({ text: "أُجّل لبقية اليوم", undo: () => save(prev) }); };
  async function run(a: Action) {
    if (a.run !== "remind") return;
    setBusy(a.id);
    const r = await fetch("/api/plans/remind", { method: "POST" }); const j = await r.json().catch(() => null); setBusy("");
    if (!r.ok) { toast(j?.error || "تعذر إرسال التذكير", "error"); return; }
    setBurst(a.id); setTimeout(() => setBurst(""), 1200);
    toast(j.sent.length ? `أُرسل تذكير إلى ${j.sent.join("، ")}` : j.missing.length ? "أُرسل لهم تذكير اليوم مسبقًا" : "أرسل جميع المناديب خططهم ✓", "success");
    onDone();
  }
  if (!all.length && !children) return null;
  return <section aria-label="ابدأ من هنا">
    <div className="mb-3 flex items-end justify-between px-1"><div><h2 className="text-[17px] font-semibold text-[var(--ink)]">ابدأ من هنا</h2><p className="text-[12px] text-[var(--muted)]">ما يستحق انتباهك الآن، الأهم أولًا</p></div>{snoozed.length > 0 && <span className="rounded-full bg-[var(--surface)] px-2.5 py-1 text-[11px] font-medium text-[var(--muted)]">{snoozed.length} مؤجلة</span>}</div>
    {all.length > 0 && !list.length && <div className="flex items-center gap-2 rounded-[20px] bg-[var(--surface)] px-4 py-3 text-sm font-medium text-[var(--ink-soft)]"><span className="es-delta" aria-hidden />أجّلت جميع المقترحات اليوم<button type="button" className="mr-auto text-xs underline" onClick={() => save([])}>استعادتها</button></div>}
    {list.length > 0 && <div className={`grid gap-3 ${list.length >= 3 ? "lg:grid-cols-3" : list.length === 2 ? "sm:grid-cols-2" : ""}`}>{list.map((a, i) => { const body = <>{a.cta}<Icon name="chevron-left" size={16} /></>; const cls = `dp-cta flex-1 ${list.length === 1 ? "sm:flex-none sm:min-w-[220px]" : ""} ${i === 0 ? "es-btn-accent" : "es-btn-soft"}`;
      return <div key={a.id} className={`es-card relative flex flex-col overflow-hidden max-sm:!p-4 ${i === 0 ? "es-hero" : ""}`}>
        <div className="flex items-start gap-3"><span className="es-iconbtn" style={{ color: ACTION_INK[a.tone] }}><Icon name={a.icon} size={20} /></span>
          <div className="min-w-0 flex-1"><div className="text-[15px] font-semibold leading-6 text-[var(--ink)]">{a.title}</div><div className="mt-0.5 text-[12px] leading-5 text-[var(--muted)]">{a.sub}</div></div></div>
        <div className="mt-auto flex items-center gap-2 pt-3">
          {a.run ? <button type="button" disabled={busy === a.id} onClick={() => void run(a)} className={`${cls} disabled:opacity-60`}>{busy === a.id ? "جارٍ الإرسال…" : body}</button>
            : <Link href={a.href || "/"} className={cls}>{body}</Link>}
          <button type="button" onClick={() => snooze(a.id)} className="es-btn-soft px-3 text-[13px] text-[var(--muted)]">لاحقًا</button>
        </div>
        {burst === a.id && <div className="pointer-events-none absolute inset-0 flex items-center justify-center" aria-hidden>{[...Array(10)].map((_, j) => <i key={j} className="absolute h-2 w-2 rounded-full" style={{ background: ["#1aa865", "#e9a23b", "#3b82f6", "#d64545", "#8b5cf6"][j % 5], ["--x" as string]: `${Math.cos(j * 0.63) * 90}px`, ["--y" as string]: `${Math.sin(j * 0.63) * 60}px`, animation: "dp-spark .9s ease-out forwards" }} />)}</div>}
      </div>; })}</div>}
    {children}
  </section>;
}

/** Floating "+" with four colored shortcuts (portal: the page wrapper animates with a transform, which breaks fixed children). */
export function QuickFab({ mgr = false }: { mgr?: boolean }) {
  const [open, setOpen] = useState(false); const [mounted, setMounted] = useState(false);
  useEffect(() => { setMounted(true); }, []);
  if (!mounted) return null;
  const items: Array<[string, string, string, string]> = mgr
    ? [["/plans", "خطة", "#e9a23b", "plans"], ["/tasks?view=full", "مهمة", "#3b82f6", "check"], ["/admin/reports", "تقرير", "#1aa865", "reports"], ["/doctors", "الأطباء", "#8b5cf6", "doctors"]]
    : [["/plans", "خطة", "#e9a23b", "plans"], ["/tasks?view=full", "مهمة", "#3b82f6", "check"], ["/library?view=signreq", "توقيع", "#8b5cf6", "signature"], ["/admin/reports", "تقرير", "#1aa865", "reports"]];
  return createPortal(<div dir="rtl" className="es-quickfab fixed bottom-[96px] left-4 z-[55] flex flex-col-reverse items-start gap-2 lg:hidden">
    <button type="button" aria-label="إجراءات سريعة" aria-expanded={open} onClick={() => setOpen(o => !o)} className="dp-cta flex h-14 w-14 items-center justify-center rounded-[18px] bg-[var(--ink)] text-3xl font-light leading-none text-[var(--page)] shadow-[0_14px_30px_-12px_rgba(16,40,44,.55)] lg:hidden"><span style={{ transform: open ? "rotate(45deg)" : "none", transition: "transform .25s" }}>＋</span></button>
    {open && items.map(([href, label, c, ic], i) => <Link key={href} href={href} onClick={() => setOpen(false)} className="dp-fab-item flex items-center gap-2 rounded-[16px] bg-[var(--surface)] py-1.5 pl-4 pr-1.5 text-sm font-semibold text-[var(--ink)] shadow-lg ring-1 ring-[var(--border)]" style={{ animationDelay: `${i * 50}ms` }}><span className="flex h-9 w-9 items-center justify-center rounded-[12px] bg-[var(--surface-2)]" style={{ color: c }}><Icon name={ic} size={18} /></span>{label}</Link>)}
  </div>, document.body);
}
