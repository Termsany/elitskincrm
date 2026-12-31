"use client";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useState } from "react";
import { api } from "@/lib/api";
import { counted, num } from "@/lib/fmt";
import { hoursAr, norm, STAGE_AR, STAGES, type Action, type Order, type OrdersData } from "@/lib/orders-core";
import { Empty, Note, Shimmer } from "@/components/ui";
import { UndoProvider, useUndo } from "@/components/UndoToast";
import { GOLD, OrderCard, OrderSheet, OrdersTabs, useMoves } from "./OrderParts";

const N = ["أوردر", "أوردران", "أوردرات", "أوردرًا"] as const;
export default function OrdersClient({ first }: { first: string | null }) { return <UndoProvider><Orders first={first} /></UndoProvider>; }

function Orders({ first }: { first: string | null }) {
  const router = useRouter(); const undo = useUndo();
  const [d, setD] = useState<OrdersData | null>(null); const [err, setErr] = useState("");
  const [fil, setFil] = useState("all"); const [q, setQ] = useState(""); const [open, setOpen] = useState<string | null>(first);
  const load = useCallback(async () => { const r = await api<OrdersData>("/api/orders"); if (r.ok) setD(r.data); setErr(r.ok ? "" : r.error); }, []);
  // lateness moves with the clock and others move the orders: read again every minute while the page is in sight
  useEffect(() => { void load(); const t = setInterval(() => { if (document.visibilityState === "visible") void load(); }, 60000); return () => clearInterval(t); }, [load]);
  const m = useMoves(load, o => router.push(`/orders/new?edit=${o.id}`));
  const close = useCallback(() => setOpen(null), []);
  const act = (o: Order, a: Action) => { setOpen(null); m.act(o, a); };
  const list = useMemo(() => {
    const w = norm(q);
    return (d?.orders ?? []).filter(o => (fil === "all" ? true : fil === "mine" ? o.mine : fil === "late" ? o.late > 0 : o.stage === fil) && (!w || norm(`${o.no} ${o.client} ${o.rep} ${o.lines.map(l => l.name).join(" ")}`).includes(w)));
  }, [d, fil, q]);
  if (!d) return err ? <Note tone="warn" className={GOLD}>{err} <button type="button" onClick={() => void load()} className="min-h-11 px-2 font-semibold underline">إعادة المحاولة</button></Note> : <Shimmer n={3} h="h-36" />;

  const { me, orders } = d, owner = me.kind === "owner", late = orders.filter(o => o.late > 0).sort((a, b) => b.late - a.late), mine = orders.filter(o => o.mine);
  const good = owner ? mine.filter(o => o.stage === "approval" && !o.low) : [];
  const title = mine.length ? `${counted(mine.length, N)} ${mine.length === 1 ? "ينتظرك" : mine.length === 2 ? "ينتظرانك" : "تنتظرك"}` : late.length && owner ? `${counted(late.length, N)} متأخرة` : "لا شيء ينتظرك الآن";
  const chosen = orders.find(o => o.id === open) ?? null;
  async function bulk() {
    let done = 0;
    for (const o of good) if ((await api(`/api/orders/${o.id}`, { method: "PATCH", body: { action: "approve", stage: "approval" } })).ok) done++;
    undo({ text: done === good.length ? `اعتمدت ${counted(done, N)}` : `اعتمدت ${done} من ${good.length}، راجع الباقي` }); await load();
  }
  const FIL: Array<[string, string]> = [["all", "الكل"], ["mine", "تنتظرني"], ["late", "متأخرة"], ["done", "تم التسليم"], ["rejected", "مرفوضة"]];
  return <div className="space-y-4 pb-24 lg:pb-6">
    <div className="flex flex-wrap items-center justify-between gap-3"><OrdersTabs on="orders" />{me.kind !== "manager" && <Link href="/orders/new" className="es-btn-accent min-h-12">أوردر جديد</Link>}</div>
    {err && <p role="status" className="text-[13px] text-[var(--warn)]">تعذر التحديث، والمعروض آخر ما حُمّل.</p>}
    <h1 className="text-balance text-[24px] font-bold leading-[1.35] text-[var(--ink)] sm:text-[28px]">{title}</h1>

    <section className="es-card" aria-label="الأوردرات في كل خطوة"><ol className="isolate grid grid-cols-5">
      {STAGES.map((s, i) => { const x = orders.filter(o => o.stage === s), l = x.filter(o => o.late > 0).length; return <li key={s} className="relative">
        {i > 0 && <span aria-hidden="true" className="absolute -start-1/2 top-[26px] h-1 w-full bg-[var(--border-strong)]" />}
        <button type="button" aria-pressed={fil === s} onClick={() => setFil(fil === s ? "all" : s)} className="flex w-full flex-col items-center gap-1 text-center">
          <span className={`relative z-[1] grid h-14 w-14 place-items-center rounded-full border-[3px] text-[22px] font-bold tabular-nums ${l ? "border-[var(--warn)] !bg-[color-mix(in_oklab,var(--gold)_16%,var(--surface))] text-[var(--warn)]" : x.length ? "border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent-text)]" : "border-[var(--border-strong)] bg-[var(--surface-2)] text-[var(--muted)]"} ${fil === s ? "ring-2 ring-[var(--accent-strong)] ring-offset-2 ring-offset-[var(--surface)]" : ""}`}>{x.length}</span>
          <span className="text-[13.5px] font-semibold text-[var(--ink)]">{STAGE_AR[s]}</span>{l > 0 && <span className="text-[13px] text-[var(--warn)]">{l} متأخر</span>}
        </button></li>; })}
    </ol></section>

    {owner && (good.length > 0 || !!d.need?.length) && <section className="es-card"><h2 className="es-card-title">ابدأ من هنا</h2><ul className="mt-1 divide-y divide-[var(--border)]">
      {good.length > 1 && <li className="flex items-center justify-between gap-3 py-3"><span className="text-[15px] text-[var(--ink)]"><b className="block font-semibold">{counted(good.length, N)} بأسعار مقبولة</b><span className="text-[13.5px] text-[var(--muted)]">السعر المنخفض يبقى لمراجعتك وحده</span></span><button type="button" disabled={m.busy} onClick={() => void bulk()} className="es-btn-accent min-h-12 shrink-0">اعتماد الكل</button></li>}
      {d.need?.map(x => <li key={x.name} className="py-3 text-[15px] text-[var(--ink)]"><b className="font-semibold" dir="auto">{x.name}</b> ناقص {num(x.wanted - x.stock)}<span className="block text-[13.5px] text-[var(--muted)]">المطلوب قبل الفوترة {num(x.wanted)}، والمخزون في دفترة {num(x.stock)}</span></li>)}
      {!!d.need?.length && <li className="pt-3"><button type="button" onClick={() => void navigator.clipboard.writeText(`طلب توريد\n${d.need!.map(x => `${x.name.trim()}: ${x.wanted - x.stock}`).join("\n")}`).then(() => undo({ text: "نُسخ طلب المورد" }), () => undo({ text: "تعذر النسخ" }))} className="es-btn-soft min-h-11">انسخ طلب المورد</button></li>}
    </ul></section>}

    <div className="space-y-3"><label className="block"><span className="sr-only">بحث في الأوردرات</span><input value={q} onChange={e => setQ(e.target.value)} placeholder="ابحث بالعميل أو المندوب أو المنتج أو الرقم" className="h-12 w-full rounded-2xl bg-[var(--field)] px-4 text-[16px] text-[var(--ink)] outline-none placeholder:text-[var(--muted)] focus:ring-2 focus:ring-[var(--accent-strong)]" /></label>
      <div className="flex gap-2 overflow-x-auto pb-1">{FIL.map(([k, n]) => <button key={k} type="button" aria-pressed={fil === k} onClick={() => setFil(k)} className="min-h-11 shrink-0 rounded-full bg-[var(--surface)] px-4 text-[14.5px] font-medium text-[var(--ink-soft)] aria-pressed:bg-[var(--accent)] aria-pressed:font-semibold aria-pressed:text-[var(--accent-ink)]">{n}{k === "late" && late.length ? ` ${late.length}` : ""}</button>)}</div></div>
    {list.length ? <div className="grid gap-3 lg:grid-cols-2">{list.map(o => <OrderCard key={o.id} o={o} busy={m.busy} onOpen={x => setOpen(x.id)} onAct={act} />)}</div>
      : <div className="es-card"><Empty icon="receipt" title={orders.length ? "لا توجد أوردرات بهذا الاختيار" : "لا توجد أوردرات بعد. أول أوردر يدخله المندوب يظهر هنا."} /></div>}

    {owner && orders.length > 0 && <section className="es-card"><h2 className="es-card-title">أين يضيع الوقت؟</h2><p className="es-card-sub">متوسط كل خطوة مقابل المسموح، بساعات العمل</p><ul className="mt-3 space-y-3">{d.averages.map(a => { const max = d.hours[a.stage]; return <li key={a.stage}>
      <div className="flex justify-between text-[14px]"><b className="font-semibold text-[var(--ink)]">{STAGE_AR[a.stage]}</b><span className="tabular-nums text-[var(--muted)]">{a.hours === null ? "لا بيانات" : `${a.hours < 1 ? hoursAr(a.hours) : num(a.hours, 1)} من ${max} س`}</span></div>
      <div className="mt-1.5 h-3 overflow-hidden rounded-full bg-[var(--surface-3)]"><span className={`block h-full rounded-full ${(a.hours ?? 0) > max ? "bg-[var(--warn)]" : "bg-[var(--accent)]"}`} style={{ width: `${Math.min(100, (a.hours ?? 0) / max * 100)}%` }} /></div></li>; })}</ul></section>}
    {chosen && <OrderSheet o={chosen} me={me} busy={m.busy} onClose={close} onAct={act} />}
    {m.sheet}
  </div>;
}
