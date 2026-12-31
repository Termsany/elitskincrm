"use client";
import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { api } from "@/lib/api";
import { counted } from "@/lib/fmt";
import { hoursAr, isOpen, STAGE_AR, type OrdersData } from "@/lib/orders-core";
import { Icon } from "@/components/Icon";
import { useUndo } from "@/components/UndoToast";

const N = ["أوردر", "أوردران", "أوردرات", "أوردرًا"] as const;
/** «الأوردرات» on the home: what is late and with whom (the owner and the manager), what waits on the reader, and a new order for a rep. */
export default function OrdersHome({ glass = false }: { glass?: boolean }) {
  const undo = useUndo(); const [d, setD] = useState<OrdersData | null>(null);
  const load = useCallback(async () => { const r = await api<OrdersData>("/api/orders"); if (r.ok) setD(r.data); }, []);
  useEffect(() => { void load(); const t = setInterval(() => { if (document.visibilityState === "visible") void load(); }, 120000); return () => clearInterval(t); }, [load]);
  if (!d) return null;
  const rep = d.me.kind === "rep", mine = d.orders.filter(o => o.mine), late = d.orders.filter(o => o.late > 0 && (!rep || o.rep_id === d.me.id)).sort((a, b) => b.late - a.late), moving = d.orders.filter(o => isOpen(o.stage) && (!rep || o.rep_id === d.me.id)).length;
  const rows = [...late, ...mine.filter(o => !late.includes(o))].slice(0, 5), waiting = mine.length ? `${counted(mine.length, N)} ${mine.length === 1 ? "ينتظرك" : mine.length === 2 ? "ينتظرانك" : "تنتظرك"}` : "";
  const line = [late.length && `${counted(late.length, N)} ${late.length < 2 ? "متأخر" : late.length === 2 ? "متأخران" : "متأخرة"}`, waiting].filter(Boolean).join("، ") || (moving ? `${counted(moving, N)} على الطريق في وقتها` : "لا توجد أوردرات مفتوحة");
  const nudge = async (id: string, holder: string, stage: string) => { const r = await api(`/api/orders/${id}`, { method: "PATCH", body: { action: "nudge", stage } }); undo({ text: r.ok ? `وصل التذكير إلى ${holder}` : r.error }); await load(); };
  return <section className={`${glass ? "es-glass rounded-[22px]" : "rounded-[24px] bg-[var(--surface)]"} p-4 sm:p-5`} aria-labelledby="orders-h">
    <div className="flex flex-wrap items-center justify-between gap-3"><div className="min-w-0"><h2 id="orders-h" className="text-[18px] font-semibold text-[var(--ink)]">الأوردرات</h2><p className={`text-[14.5px] ${late.length ? "font-medium text-[var(--warn)]" : "text-[var(--ink-soft)]"}`}>{line}</p></div>
      <div className="flex gap-2">{rep && <Link href="/orders/new" className="es-btn-accent min-h-11">أوردر جديد</Link>}<Link href="/orders" className="es-btn-soft min-h-11">كل الأوردرات</Link></div></div>
    {rows.length > 0 && <ul className={glass ? "mt-3 grid gap-2" : "mt-2 divide-y divide-[var(--border)]"}>{rows.map(o => <li key={o.id} className={`flex items-center gap-2 ${glass ? "es-glass-in es-glass-press relative rounded-[16px] px-3" : "py-1"}`}>
      <Link href={`/orders?order=${o.id}`} className={`${glass ? "es-cover " : ""}flex min-h-14 min-w-0 flex-1 flex-col justify-center rounded-xl py-1.5`}><b className="truncate text-[15.5px] font-semibold text-[var(--ink)]" dir="auto">{o.client}</b><span className={`text-[14px] ${o.late > 0 ? "text-[var(--warn)]" : "text-[var(--ink-soft)]"}`}>{STAGE_AR[o.stage]}{o.late > 0 ? `، عند ${o.holder}، متأخر ${hoursAr(o.late)}` : "، ينتظرك"}</span></Link>
      {o.can.includes("nudge") && !o.mine ? <button type="button" disabled={o.nudged} onClick={() => void nudge(o.id, o.holder, o.stage)} className="es-btn-soft relative z-[1] min-h-11 shrink-0 disabled:opacity-60">{o.nudged ? "تم التذكير" : "تذكير"}</button> : <Icon name="chevron-left" size={18} className="shrink-0 text-[var(--muted)]" />}</li>)}</ul>}
  </section>;
}
