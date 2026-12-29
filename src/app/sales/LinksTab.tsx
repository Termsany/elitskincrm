"use client";
import { useCallback, useEffect, useState } from "react";
import { api } from "@/lib/api";
import { useToast } from "@/components/Toast";
import { Icon } from "@/components/Icon";
import { ACCENT_SM, FIELD_SM, Note, Pill, Shimmer } from "@/components/ui";
import { money, NO_PRICE } from "./sales-ui";
import { ClientLinks } from "./guard";
import { BranchLinks } from "./branches";

type Product = { id: string; name: string; color: string; rep_id: string | null; rep_name: string | null; rep_active: boolean; price: number | null; daftra_product_id: number | null; daftra_name: string | null; shared_rep_id: string | null; shared_rep_name: string | null; shared_pct: number | null };
type Item = { item: string; value: number; lines: number; product_id: string | null; mapped: boolean; rep: string | null };
type Data = { year: number; items: Item[]; products: Product[]; reps: Array<{ id: string; name: string; house: boolean }>; daftra: Array<{ id: number; name: string; price: number | null; lines: number }>; unassigned: number };

/**
 * «الربط» — the one place the owner sets, per product, its one rep and its Daftra price, and which Daftra items count as
 * which product. The owner also routes Daftra customers and branches here. The sales manager sees the product table read-only.
 */
/** A heavy section loads only when the owner opens it, so the tab itself opens at once. */
function Later({ title, hint, children }: { title: string; hint: string; children: React.ReactNode }) {
  const [open, setOpen] = useState(false);
  if (open) return <>{children}</>;
  return <button type="button" onClick={() => setOpen(true)} className="es-card flex min-h-14 w-full items-center gap-3 text-right hover:bg-[var(--surface-2)]">
    <span className="min-w-0 flex-1"><span className="block font-semibold text-[var(--ink)]">{title}</span><span className="block text-xs text-[var(--muted)]">{hint}</span></span>
    <span className="shrink-0 text-sm font-semibold text-[var(--accent-text)]">فتح ‹</span>
  </button>;
}

/**
 * A shared product: a second rep sees and presents it beside its owner; its sales and targets stay with the owner.
 * Closed until the owner opens it, so the table stays one line per product; the sales manager reads it without changing it.
 */
function Share({ p, reps, owner, onSave }: { p: Product; reps: Data["reps"]; owner: boolean; onSave: (rep: string | null) => void }) {
  const [open, setOpen] = useState(false);
  const [rep, setRep] = useState(p.shared_rep_id || "");
  const others = reps.filter(r => r.id !== p.rep_id && !r.house);
  if (!p.rep_id || (!owner && !p.shared_rep_id)) return null;
  if (!open) return <div className="flex flex-wrap items-center gap-x-2 text-[11.5px] text-[var(--muted)] sm:col-span-3">
    {p.shared_rep_id && <span>منتج مشترك: يعرضه أيضًا {p.shared_rep_name || "—"}، ومبيعاته وهدفه لمندوب المنتج.</span>}
    {owner && <button type="button" onClick={() => setOpen(true)} className="min-h-11 px-1 font-semibold text-[var(--accent-text)]">{p.shared_rep_id ? "تعديل" : "إضافة مندوب ثانٍ يعرض المنتج"}</button>}
  </div>;
  return <div className="flex flex-wrap items-end gap-2 rounded-xl bg-[var(--surface-2)] p-2.5 sm:col-span-3">
    <label className="min-w-48 flex-1 text-[11px] text-[var(--muted)]">المندوب الثاني (يرى المنتج ويعرضه، والمبيعات والهدف لمندوب المنتج)
      <select value={rep} onChange={e => setRep(e.target.value)} className={`${FIELD_SM} mt-1 w-full`}>
        <option value="">— بلا مندوب ثانٍ —</option>
        {others.map(r => <option key={r.id} value={r.id}>{r.name}</option>)}
      </select></label>
    <button type="button" disabled={rep === (p.shared_rep_id || "")} onClick={() => { onSave(rep || null); setOpen(false); }} className={ACCENT_SM}>حفظ</button>
    <button type="button" onClick={() => setOpen(false)} className="min-h-11 px-2 text-sm text-[var(--muted)]">إلغاء</button>
  </div>;
}

type Run = { id: string; started_at: string; finished_at: string | null; status: "running" | "ok" | "partial" | "failed" | "cut"; invoices: number; updated: number; failed: number; returns_failed: number; prune_skipped: boolean; mirror_invoices: number | null; mirror_net: number | null; message: string };
const RUN: Record<Run["status"], [string, "ok" | "warn" | "bad" | "mute"]> = { ok: ["اكتملت", "ok"], partial: ["اكتملت مع نواقص", "warn"], failed: ["فشلت", "bad"], running: ["جارية", "mute"], cut: ["انقطعت", "bad"] };
const runTime = (at: string) => new Intl.DateTimeFormat("ar-EG-u-nu-latn", { timeZone: "Asia/Riyadh", day: "numeric", month: "short", hour: "numeric", minute: "2-digit" }).format(new Date(at));

/** «سجل المزامنة»: what each Daftra sync read and what it left behind, newest first. */
function Runs() {
  const [runs, setRuns] = useState<Run[] | null>(null);
  const [error, setError] = useState("");
  useEffect(() => { void api<{ runs: Run[] }>("/api/admin/daftra/runs").then(r => r.ok ? setRuns(r.data.runs) : setError(r.error)); }, []);
  if (error) return <Note tone="bad">{error}</Note>;
  if (!runs) return <Shimmer n={1} h="h-24" />;
  return <section className="es-card !p-4">
    <h3 className="text-[14px] font-semibold text-[var(--ink)]">سجل المزامنة مع دفترة</h3>
    <p className="mb-2 text-[11.5px] text-[var(--muted)]">آخر {runs.length} تشغيلًا. «المخزّن» هو عدد فواتير البيع وصافيها قبل الضريبة في «الميدان» بعد التشغيل، للمقارنة مع دفترة.</p>
    {!runs.length ? <div className="text-[12px] text-[var(--muted)]">لم يُسجَّل أي تشغيل بعد. يبدأ السجل من أول مزامنة بعد هذا التحديث.</div>
      : <div className="divide-y divide-[var(--border)]">{runs.map(r => <div key={r.id} className="py-2.5">
        <div className="flex flex-wrap items-center gap-2 text-[13px] text-[var(--ink)]"><Pill tone={RUN[r.status][1]}>{RUN[r.status][0]}</Pill><b className="font-medium">{runTime(r.started_at)}</b>
          {r.finished_at && <span className="text-[11.5px] text-[var(--muted)]">استغرقت {Math.max(1, Math.round((new Date(r.finished_at).getTime() - new Date(r.started_at).getTime()) / 1000))} ث</span>}</div>
        <div className="mt-0.5 text-[11.5px] leading-6 text-[var(--muted)]">
          {r.status === "failed" || r.status === "cut" ? (r.message || "توقفت قبل أن تكتمل") : <>
            {r.invoices} فاتورة في دفترة · قُرئ منها {r.updated}
            {r.failed > 0 && <span className="text-[var(--warn)]"> · تعذّر {r.failed}</span>}
            {r.returns_failed > 0 && <span className="text-[var(--warn)]"> · مرتجعات لم تُقرأ {r.returns_failed}</span>}
            {r.prune_skipped && <span className="text-[var(--warn)]"> · لم يُحذف المحذوف من دفترة</span>}
            {r.mirror_invoices !== null && <> · المخزّن {r.mirror_invoices} فاتورة بصافي {money(r.mirror_net ?? 0)}</>}
          </>}
        </div>
      </div>)}</div>}
  </section>;
}

export default function LinksTab({ today, owner }: { today: string; owner: boolean }) {
  const toast = useToast();
  const [d, setD] = useState<Data | null>(null);
  const [syncing, setSyncing] = useState(false);
  const year = Number(today.slice(0, 4));
  const load = useCallback(async () => { const r = await api<Data>(`/api/admin/sales/items?year=${year}`); if (r.ok) setD(r.data); else toast(r.error, "error"); }, [year, toast]);
  useEffect(() => { void load(); }, [load]);
  async function put(body: Record<string, unknown>, ok: string) {
    const r = await api("/api/admin/sales/items", { method: "PUT", body });
    if (!r.ok) { toast(r.error, "error"); return; }
    toast(ok, "success"); await load();
  }
  async function sync() {
    setSyncing(true);
    const r = await api("/api/admin/daftra/sync", { method: "POST" });
    setSyncing(false);
    toast(r.ok ? "تم تحديث الأصناف والأسعار والعملاء من دفترة" : r.error, r.ok ? "success" : "error");
    if (r.ok) await load();
  }
  if (!d) return <Shimmer n={3} h="h-24" />;
  const unmapped = d.items.filter(i => !i.product_id);

  return <div className="space-y-3">
    <section className="es-card !p-4">
      <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
        <div><h3 className="text-[14px] font-semibold text-[var(--ink)]">المنتجات: المندوب والسعر</h3><p className="text-[11.5px] text-[var(--muted)]">لكل منتج مندوب واحد تُحتسب له كل مبيعاته، وسعره من صنف دفترة (قبل الضريبة). المنتج المشترك يُضاف له مندوب ثانٍ يعرضه.</p></div>
        {owner && <button type="button" disabled={syncing} onClick={() => void sync()} className={ACCENT_SM}><span className={syncing ? "animate-spin" : ""}><Icon name="repeat" size={15} /></span>{syncing ? "جارٍ التحديث…" : "تحديث من دفترة"}</button>}
      </div>
      <div className="divide-y divide-[var(--border)]">{d.products.map(p => <div key={p.id} className="grid gap-2 py-3 sm:grid-cols-[1fr_12rem_16rem] sm:items-center">
        <div className="min-w-0"><div className="flex items-center gap-2"><i className="h-2.5 w-2.5 rounded-full" style={{ background: p.color }} /><b className="truncate text-[13.5px] font-medium text-[var(--ink)]" dir="auto">{p.name}</b></div>
          <div className="text-[11.5px] text-[var(--muted)]">{p.price ? <>السعر {money(p.price)}{p.daftra_name ? ` · ${p.daftra_name}` : ""}</> : <span className="text-[var(--warn)]">{NO_PRICE}</span>}</div></div>
        <label className="text-[11px] text-[var(--muted)]">المندوب
          <select disabled={!owner} value={p.rep_id || ""} onChange={e => void put({ action: "owner", product_id: p.id, rep_id: e.target.value || null }, `${p.name}: ${d.reps.find(r => r.id === e.target.value)?.name || "بلا مندوب"}`)} className={`${FIELD_SM} mt-1 w-full`}>
            <option value="">— بلا مندوب —</option>
            {p.rep_id && !d.reps.some(r => r.id === p.rep_id) && <option value={p.rep_id}>{p.rep_name} (متوقف)</option>}
            {d.reps.map(r => <option key={r.id} value={r.id}>{r.house ? `${r.name} (مبيعات الشركة)` : r.name}</option>)}
          </select></label>
        <label className="text-[11px] text-[var(--muted)]">صنف دفترة (السعر)
          <select disabled={!owner} value={p.daftra_product_id ?? ""} onChange={e => void put({ action: "price", product_id: p.id, daftra_product_id: e.target.value ? Number(e.target.value) : null }, `ربط سعر ${p.name}`)} className={`${FIELD_SM} mt-1 w-full`}>
            <option value="">— بلا ربط —</option>
            {d.daftra.map(x => <option key={x.id} value={x.id}>{x.name} · {x.price ? money(x.price) : "بلا سعر"}</option>)}
          </select></label>
        <Share key={`${p.id}:${p.rep_id}:${p.shared_rep_id}`} p={p} reps={d.reps} owner={owner} onSave={rep => void put({ action: "share", product_id: p.id, rep_id: rep }, rep ? `${p.name}: أُضيف مندوب ثانٍ` : `${p.name}: أُلغي المندوب الثاني`)} />
      </div>)}</div>
    </section>

    <section className="es-card !p-4">
      <div className="mb-2 flex flex-wrap items-center justify-between gap-2"><h3 className="text-[14px] font-semibold text-[var(--ink)]">أصناف فواتير دفترة ← المنتج</h3>{d.unassigned > 0 && <Pill tone="warn">بلا مندوب {money(d.unassigned)}</Pill>}</div>
      {unmapped.length > 0 && <Note tone="warn" className="mb-2">{unmapped.length} صنف في فواتير {d.year} لم يُطابق أي منتج — اختر المنتج لكل واحد.</Note>}
      {!d.items.length ? <div className="text-[12px] text-[var(--muted)]">لا توجد فواتير في {d.year}</div> : <div className="divide-y divide-[var(--border)]">{d.items.map(i => <div key={i.item} className="grid gap-1.5 py-2.5 sm:grid-cols-[1fr_14rem] sm:items-center">
        <div className="min-w-0"><div className="truncate text-[13px] text-[var(--ink)]" dir="auto">{i.item}</div><div className="text-[11px] text-[var(--muted)]">{money(i.value)} · {i.lines} سطر · {i.rep || <span className="text-[var(--warn)]">بلا مندوب</span>}{i.mapped ? " · ربط يدوي" : i.product_id ? " · تلقائي بالاسم" : ""}</div></div>
        <select disabled={!owner} value={i.mapped ? i.product_id || "" : ""} onChange={e => void put({ item: i.item, product_id: e.target.value || null }, e.target.value ? "رُبط الصنف" : "عاد للربط التلقائي")} aria-label={`منتج ${i.item}`} className={`${FIELD_SM} w-full`}>
          <option value="">{i.product_id && !i.mapped ? `تلقائي: ${d.products.find(p => p.id === i.product_id)?.name || "—"}` : "— تلقائي بالاسم —"}</option>
          {d.products.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
        </select>
      </div>)}</div>}
    </section>

    {owner && <div className="space-y-3">
      <Later title="ربط عملاء دفترة بالعيادات والمناديب" hint="لمتابعة التحصيل وملف العيادة"><ClientLinks /></Later>
      <Later title="فروع عملاء دفترة" hint="العميل الذي له أكثر من عيادة"><BranchLinks /></Later>
      <Later title="سجل المزامنة مع دفترة" hint="متى قُرئت الأرقام آخر مرة وما الذي لم يُقرأ"><Runs /></Later>
    </div>}
  </div>;
}
