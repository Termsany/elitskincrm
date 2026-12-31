"use client";
import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import Link from "next/link";
import { Icon } from "@/components/Icon";
import type { useToast } from "@/components/Toast";

/** Motion of the quick button (the home page puts it in its <style>). */
export const DASH_STYLE = `
@keyframes dp-pop{0%{transform:scale(.6);opacity:0}70%{transform:scale(1.12)}100%{transform:scale(1);opacity:1}}
.dp-cta{transition:transform .2s cubic-bezier(.2,.8,.2,1),box-shadow .2s}.dp-cta:hover{transform:translateY(-2px)}.dp-cta:active{transform:scale(.96)}
.dp-fab-item{animation:dp-pop .35s cubic-bezier(.2,.8,.2,1) both}
@media (prefers-reduced-motion:reduce){.dp-fab-item{animation:none}.dp-cta{transition:none}}
`;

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
