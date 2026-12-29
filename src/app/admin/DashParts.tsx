"use client";
import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import Link from "next/link";
import { Icon } from "@/components/Icon";
import { useToast } from "@/components/Toast";
import { useUndo } from "@/components/UndoToast";
import { homeNeeds, NEEDS_SHOWN, type Need, type NeedIn } from "@/lib/dash-health";

/** Motion of the quick button (the home page puts it in its <style>). */
export const DASH_STYLE = `
@keyframes dp-pop{0%{transform:scale(.6);opacity:0}70%{transform:scale(1.12)}100%{transform:scale(1);opacity:1}}
.dp-cta{transition:transform .2s cubic-bezier(.2,.8,.2,1),box-shadow .2s}.dp-cta:hover{transform:translateY(-2px)}.dp-cta:active{transform:scale(.96)}
.dp-fab-item{animation:dp-pop .35s cubic-bezier(.2,.8,.2,1) both}
@media (prefers-reduced-motion:reduce){.dp-fab-item{animation:none}.dp-cta{transition:none}}
`;

/**
 * «يحتاج قرارك الآن»: the navy strip at the top of the home, the first three of lib/dash-health homeNeeds and the rest on
 * «عرض الكل». Reminding and putting off happen in place; plans open their sheet.
 */
export function NeedsStrip({ input, today, onPlans, onDone, onShown }: { input: NeedIn; today: string; onPlans: () => void; onDone: () => void; onShown: (ids: string) => void }) {
  const toast = useToast(); const undo = useUndo();
  const [snoozed, setSnoozed] = useState<string[]>([]); const [busy, setBusy] = useState(""); const [all, setAll] = useState(false);
  useEffect(() => { fetch("/api/me/dash-snooze", { cache: "no-store" }).then(r => r.ok ? r.json() : null).then(j => j && setSnoozed(j.ids || [])).catch(() => {}); }, [today]);
  const needs = homeNeeds(input, snoozed), list = all ? needs : needs.slice(0, NEEDS_SHOWN), later = homeNeeds(input).length - needs.length;
  const shownIds = list.map(n => n.id).join(",");
  useEffect(() => { onShown(shownIds); }, [shownIds, onShown]);
  const save = (ids: string[]) => { setSnoozed(ids); void fetch("/api/me/dash-snooze", { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ ids }) }).catch(() => {}); };
  const snooze = (id: string) => { const prev = snoozed; save([...snoozed, id]); undo({ text: "أُجّل لبقية اليوم", undo: () => save(prev) }); };
  async function run(n: Need) {
    if (n.run === "plans") { onPlans(); return; }
    setBusy(n.id); await remindPlans(toast); setBusy(""); onDone();
  }
  return <section aria-labelledby="needs-h" className="rounded-[24px] bg-[var(--navy)] p-4 text-white sm:p-5">
    <div className="flex items-center justify-between gap-3">
      <h2 id="needs-h" className="text-[17px] font-semibold">{needs.length ? "يحتاج قرارك الآن" : "لا شيء ينتظرك الآن"}</h2>
      {needs.length > NEEDS_SHOWN ? <button type="button" aria-expanded={all} onClick={() => setAll(!all)} className="min-h-11 rounded-xl px-3 text-[14px] font-semibold hover:bg-white/10">{all ? "عرض أقل" : `عرض الكل (${needs.length})`}</button>
        : later > 0 ? <button type="button" onClick={() => save([])} className="min-h-11 rounded-xl px-3 text-[14px] hover:bg-white/10">إظهار المؤجّل ({later})</button> : null}
    </div>
    {list.length > 0 && <ul className={`mt-3 grid gap-3 ${list.length > 1 ? "md:grid-cols-2" : ""} ${list.length > 2 ? "xl:grid-cols-3" : ""}`}>{list.map(n => {
      const body = busy === n.id ? "جارٍ الإرسال…" : n.cta, cls = "es-btn-accent disabled:opacity-60";
      return <li key={n.id} className="flex min-w-0 flex-col gap-2 rounded-[18px] bg-white/10 p-3.5">
        <div className="flex items-start gap-2.5"><Icon name={n.icon} size={20} className="mt-0.5 shrink-0" />
          <div className="min-w-0"><div className="text-[15px] font-semibold leading-6">{n.title}</div><div className="line-clamp-2 text-[13px] leading-5 text-white/80">{n.sub}</div></div></div>
        <div className="mt-auto flex items-center gap-2">
          {n.run ? <button type="button" disabled={!!busy} onClick={() => void run(n)} className={cls}>{body}</button> : <Link href={n.href || "/admin"} className={cls}>{body}</Link>}
          {n.snooze && <button type="button" onClick={() => snooze(n.id)} className="min-h-11 rounded-[14px] px-3 text-[14px] hover:bg-white/10">لاحقًا</button>}
        </div>
      </li>; })}</ul>}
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
