"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import Link from "next/link";
import { Icon } from "@/components/Icon";
import { useToast } from "@/components/Toast";
import { useUndo } from "@/components/UndoToast";
import Sheet, { btnSoft } from "@/components/Sheet";
import { homeNeeds, type Need, type NeedIn } from "@/lib/dash-health";

/** Motion of the quick button (the home page puts it in its <style>). */
export const DASH_STYLE = `
@keyframes dp-pop{0%{transform:scale(.6);opacity:0}70%{transform:scale(1.12)}100%{transform:scale(1);opacity:1}}
.dp-cta{transition:transform .2s cubic-bezier(.2,.8,.2,1),box-shadow .2s}.dp-cta:hover{transform:translateY(-2px)}.dp-cta:active{transform:scale(.96)}
.dp-fab-item{animation:dp-pop .35s cubic-bezier(.2,.8,.2,1) both}
@media (prefers-reduced-motion:reduce){.dp-fab-item{animation:none}.dp-cta{transition:none}}
`;

/**
 * The one line above the cards: how many things wait for a decision (the decisions queue), or how many notes there are when
 * nothing waits. «راجع» opens every one of them (lib/dash-health homeNeeds) with its action; plans open their own sheet.
 */
export function NeedsLine({ input, today, onPlans, onDone }: { input: NeedIn; today: string; onPlans: () => void; onDone: () => void }) {
  const toast = useToast(); const undo = useUndo();
  const [snoozed, setSnoozed] = useState<string[]>([]); const [busy, setBusy] = useState(""); const [open, setOpen] = useState(false);
  const from = useRef<HTMLButtonElement | null>(null);
  const close = useCallback(() => { setOpen(false); from.current?.focus(); }, []);
  useEffect(() => { fetch("/api/me/dash-snooze", { cache: "no-store" }).then(r => r.ok ? r.json() : null).then(j => j && setSnoozed(j.ids || [])).catch(() => {}); }, [today]);
  const needs = homeNeeds(input, snoozed), later = homeNeeds(input).length - needs.length, n = input.pendingTotal;
  const save = (ids: string[]) => { setSnoozed(ids); void fetch("/api/me/dash-snooze", { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ ids }) }).catch(() => {}); };
  const snooze = (id: string) => { const prev = snoozed; save([...snoozed, id]); undo({ text: "أُجّل لبقية اليوم", undo: () => save(prev) }); };
  async function run(x: Need) {
    if (x.run === "plans") { from.current?.focus(); setOpen(false); onPlans(); return; }
    setBusy(x.id); await remindPlans(toast); setBusy(""); onDone();
  }
  const title = n ? (n === 1 ? "أمر واحد يحتاج قرارك" : n === 2 ? "أمران يحتاجان قرارك" : `${n} ${n <= 10 ? "أمور" : "أمرًا"} تحتاج قرارك`) : "لا شيء ينتظر قرارك";
  const sub = n ? input.inbox.filter(x => x.count > 0).map(x => x.count === 1 ? x.noun[0] : `${x.noun[1]}: ${x.count}`).join(" · ") : needs.length ? "توجد ملاحظات تستحق النظر" : "";
  return <section aria-labelledby="needs-h" className="flex items-center gap-3 rounded-[22px] bg-[var(--navy)] px-4 py-3.5 text-white sm:gap-4 sm:px-5">
    <Icon name="work" size={24} className="shrink-0" />
    <div className="min-w-0 flex-1"><h2 id="needs-h" className="text-[16px] font-semibold leading-6">{title}</h2>{sub && <p className="line-clamp-2 text-[14px] leading-5 text-white/80">{sub}</p>}</div>
    {(needs.length > 0 || later > 0) && <button ref={from} type="button" aria-haspopup="dialog" onClick={() => setOpen(true)} className="es-btn-accent shrink-0 sm:!px-6">راجع</button>}
    {open && <Sheet title="يحتاج قرارك" onClose={close} footer={<>
      {later > 0 && <button type="button" onClick={() => save([])} className={btnSoft}>إظهار المؤجّل ({later})</button>}<button type="button" className={`${btnSoft} flex-1`} onClick={close}>إغلاق</button></>}>
      {!needs.length && <p className="py-6 text-center text-[14px] text-[var(--ink-soft)]">لا شيء ينتظرك الآن</p>}
      <ul className="divide-y divide-[var(--border)]">{needs.map(x => <li key={x.id} className="flex flex-wrap items-center gap-x-3 gap-y-2 py-3.5">
        <span className="grid h-10 w-10 shrink-0 place-items-center rounded-[13px] bg-[var(--surface-2)] text-[var(--navy)]"><Icon name={x.icon} size={20} /></span>
        <div className="min-w-[180px] flex-1"><div className="text-[15px] font-semibold leading-6 text-[var(--ink)]">{x.title}</div><div className="text-[13.5px] leading-5 text-[var(--ink-soft)]">{x.sub}</div></div>
        <div className="flex shrink-0 gap-1.5">
          {x.run ? <button type="button" disabled={!!busy} onClick={() => void run(x)} className="es-btn-accent disabled:opacity-60">{busy === x.id ? "جارٍ الإرسال…" : x.cta}</button> : <Link href={x.href || "/admin"} className="es-btn-accent">{x.cta}</Link>}
          {x.snooze && <button type="button" onClick={() => snooze(x.id)} className="es-btn-soft">لاحقًا</button>}
        </div>
      </li>)}</ul>
    </Sheet>}
  </section>;
}

/** Reminds the reps who have not sent next week's plan (each at most once a day) and says who got it. */
export async function remindPlans(toast: ReturnType<typeof useToast>) {
  const r = await fetch("/api/plans/remind", { method: "POST" }).catch(() => null), j = await r?.json().catch(() => null);
  if (!r?.ok) { toast(j?.error || "تعذر إرسال التذكير", "error"); return; }
  toast(j.sent.length ? `أُرسل تذكير إلى ${j.sent.join("، ")}` : j.missing.length ? "أُرسل لهم تذكير اليوم مسبقًا" : "أرسل جميع المناديب خططهم ✓", "success");
}

/** Floating "+" with four colored shortcuts (portal: the page wrapper animates with a transform, which breaks fixed children). */
export function QuickFab({ mgr = false }: { mgr?: boolean }) {
  const [open, setOpen] = useState(false); const [mounted, setMounted] = useState(false);
  useEffect(() => { setMounted(true); }, []);
  if (!mounted) return null;
  const items: Array<[string, string, string, string]> = mgr
    ? [["/plans", "خطة", "#e9a23b", "plans"], ["/tasks?view=full", "مهمة", "#3b82f6", "check"], ["/admin/reports", "تقرير", "#1aa865", "reports"], ["/doctors", "الأطباء", "#8b5cf6", "doctors"]]
    : [["/plans", "خطة", "#e9a23b", "plans"], ["/tasks?view=full", "مهمة", "#3b82f6", "check"], ["/library?view=signreq", "توقيع", "#8b5cf6", "signature"], ["/admin/reports", "تقرير", "#1aa865", "reports"]];
  return createPortal(<div dir="rtl" className="es-quickfab fixed bottom-[96px] left-4 z-[55] flex flex-col-reverse items-start gap-2 md:hidden">
    <button type="button" aria-label="إجراءات سريعة" aria-expanded={open} onClick={() => setOpen(o => !o)} className="dp-cta flex h-14 w-14 items-center justify-center rounded-[18px] bg-[var(--ink)] text-3xl font-light leading-none text-[var(--page)] shadow-[0_14px_30px_-12px_rgba(16,40,44,.55)] md:hidden"><span style={{ transform: open ? "rotate(45deg)" : "none", transition: "transform .25s" }}>＋</span></button>
    {open && items.map(([href, label, c, ic], i) => <Link key={href} href={href} onClick={() => setOpen(false)} className="dp-fab-item flex items-center gap-2 rounded-[16px] bg-[var(--surface)] py-1.5 pl-4 pr-1.5 text-sm font-semibold text-[var(--ink)] shadow-lg ring-1 ring-[var(--border)]" style={{ animationDelay: `${i * 50}ms` }}><span className="flex h-9 w-9 items-center justify-center rounded-[12px] bg-[var(--surface-2)]" style={{ color: c }}><Icon name={ic} size={18} /></span>{label}</Link>)}
  </div>, document.body);
}
