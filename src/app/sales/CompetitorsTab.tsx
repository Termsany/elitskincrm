"use client";
import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { api } from "@/lib/api";
import { L, num, sar } from "@/lib/fmt";
import type { CatalogView, CompetitorReport } from "@/lib/competitors";
import { useToast } from "@/components/Toast";
import { Icon } from "@/components/Icon";
import { ACCENT_SM, Empty, FIELD_SM, INK, Note, Pill, SEG, SEG_BTN, Shimmer, SOFT_SM, TD, TH, Track } from "@/components/ui";

type Product = CompetitorReport["products"][number];
type Unknown = CatalogView["unknown"][number];
const day = (d: string) => new Date(`${d}T12:00:00Z`).toLocaleDateString(L, { day: "numeric", month: "short", timeZone: "UTC" });
const PERIODS = [30, 90, 180, 365] as const;
const PERIOD_AR: Record<number, string> = { 30: "30 يومًا", 90: "90 يومًا", 180: "6 أشهر", 365: "12 شهرًا" };

/** «المنافسون»: what reps report from the field, and the catalog it is matched against. Owner and sales manager. */
export default function CompetitorsTab() {
  const [view, setView] = useState<"report" | "catalog">("report");
  useEffect(() => { if (new URLSearchParams(window.location.search).get("view") === "catalog") setView("catalog"); }, []);
  return <div className="space-y-3">
    <div className={`${SEG} !h-10 w-fit`}>
      <button type="button" aria-pressed={view === "report"} onClick={() => setView("report")} className={`${SEG_BTN} px-4`}>السوق</button>
      <button type="button" aria-pressed={view === "catalog"} onClick={() => setView("catalog")} className={`${SEG_BTN} px-4`}>الكتالوج</button>
    </div>
    {view === "report" ? <ReportView /> : <CatalogEditor />}
  </div>;
}

function Trend({ t }: { t: number | null }) {
  if (t === null) return <span className={`text-[11px] ${INK.mute}`}>جديد</span>;
  return <span className={`text-[11px] font-semibold tabular-nums ${t > 0 ? INK.bad : t < 0 ? INK.ok : INK.mute}`} dir="ltr">{t > 0 ? `+${t}%` : t < 0 ? `−${Math.abs(t)}%` : "0%"}</span>;
}

function ReportView() {
  const [days, setDays] = useState<number>(90);
  const [d, setD] = useState<CompetitorReport | null>(null); const [err, setErr] = useState("");
  const [open, setOpen] = useState<string | null>(null);
  const load = useCallback(async () => { const r = await api<CompetitorReport>(`/api/competitors?days=${days}`); if (r.ok) { setD(r.data); setErr(""); } else setErr(r.error); }, [days]);
  useEffect(() => { setD(null); void load(); }, [load]);
  return <>
    <div className="es-card flex flex-wrap items-center justify-between gap-2 !p-3">
      <span className="text-[12px] text-[var(--muted)]">{d ? `${day(d.from)} – ${day(d.to)} مقابل ${PERIOD_AR[days]} قبلها` : ""}</span>
      <div className={`${SEG} !h-9`}>{PERIODS.map(p => <button key={p} type="button" aria-pressed={days === p} onClick={() => setDays(p)} className={`${SEG_BTN} whitespace-nowrap px-3`}>{PERIOD_AR[p]}</button>)}</div>
    </div>
    {err && <Note tone="bad">{err}</Note>}
    {!d ? <Shimmer n={3} h="h-32" /> : <>
      <section className="es-card !p-4"><div className="grid grid-cols-2 gap-4 sm:grid-cols-4">
        <Fig label="مرات الذكر" v={num(d.total)} sub={<>السابقة {num(d.prevTotal)}</>} />
        <Fig label="منتجات منافسة" v={num(d.products.length)} />
        <Fig label="عيادات تستخدم منافسًا" v={num(new Set(d.products.flatMap(p => p.using.map(u => u.clinic))).size)} />
        <Fig label="أسماء بانتظار الإضافة" v={num(d.unknown.length)} tone={d.unknown.length ? INK.warn : undefined} />
      </div></section>
      {!d.products.length ? <section className="es-card"><Empty icon="flag" title="لم يُذكر منتج منافس من الكتالوج في هذه الفترة" /></section>
        : <section className="es-card !p-4">
          <h3 className="es-card-title mb-2">المنتجات المنافسة</h3>
          <ul className="divide-y divide-[var(--border)]">{d.products.map((p, i) => <ProductRow key={p.id} p={p} rank={i + 1} max={d.products[0].mentions} open={open === p.id} toggle={() => setOpen(open === p.id ? null : p.id)} />)}</ul>
        </section>}
      <div className="grid gap-3 lg:grid-cols-2">
        <section className="es-card !p-4"><h3 className="es-card-title mb-2">أحدث العروض</h3>
          {!d.offers.length ? <p className="py-3 text-center text-[12.5px] text-[var(--muted)]">لا عروض مسجلة</p>
            : <ul className="divide-y divide-[var(--border)]">{d.offers.map((o, i) => <li key={i} className="py-2"><div className="text-[13px] text-[var(--ink)]" dir="auto"><b className="font-medium">{o.product}</b> · {o.offer}</div>
              <div className="text-[11px] text-[var(--muted)]" dir="auto">{day(o.day)} · {o.doctor} · {o.rep}</div></li>)}</ul>}</section>
        <section className="es-card !p-4"><h3 className="es-card-title mb-3">المدن الأعلى ذكرًا</h3>
          {!d.cities.length ? <p className="py-3 text-center text-[12.5px] text-[var(--muted)]">لا بيانات</p>
            : <ul className="space-y-2.5">{d.cities.map(c => <li key={c.name}><div className="mb-1 flex justify-between text-[12.5px]"><span dir="auto">{c.name}</span><span className="tabular-nums text-[var(--muted)]">{c.count}</span></div><Track value={c.count} max={d.cities[0].count} /></li>)}</ul>}</section>
      </div>
      <UnknownNames rows={d.unknown} companies={d.companies} products={d.catalogProducts} onDone={() => void load()} />
    </>}
  </>;
}

function Fig({ label, v, sub, tone }: { label: string; v: string; sub?: React.ReactNode; tone?: string }) {
  return <div className="min-w-0"><div className="truncate text-[12px] text-[var(--muted)]">{label}</div><div className={`truncate text-[22px] font-light tabular-nums ${tone || "text-[var(--ink)]"}`}>{v}</div>{sub && <div className="text-[11px] tabular-nums text-[var(--muted)]">{sub}</div>}</div>;
}

function ProductRow({ p, rank, max, open, toggle }: { p: Product; rank: number; max: number; open: boolean; toggle: () => void }) {
  const pr = p.prices;
  return <li>
    <button type="button" onClick={toggle} aria-expanded={open} className="flex w-full items-center gap-3 rounded-xl px-1 py-3 text-right transition hover:bg-[var(--surface-2)]">
      <span className="w-5 shrink-0 text-center text-[12px] tabular-nums text-[var(--muted)]">{rank}</span>
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-baseline gap-x-2"><b className="truncate text-[14px] font-medium text-[var(--ink)]" dir="auto">{p.name}</b><span className="text-[11.5px] text-[var(--muted)]" dir="auto">{p.company}</span></div>
        <div className="mt-1.5 max-w-xs"><Track value={p.mentions} max={max} /></div>
        {p.threatens.length > 0 && <div className="mt-1 truncate text-[11px] text-[var(--muted)]" dir="auto">ينافس {p.threatens.map(t => t.name).join("، ")}</div>}
      </div>
      <div className="shrink-0 text-center"><div className="text-[15px] font-semibold tabular-nums text-[var(--ink)]">{p.mentions}</div><div className="flex items-center justify-center gap-1 text-[10.5px] text-[var(--muted)]">ذكر <Trend t={p.trend} /></div></div>
      <div className="w-14 shrink-0 text-center"><div className={`text-[15px] font-semibold tabular-nums ${p.clinics ? INK.bad : INK.mute}`}>{p.clinics}</div><div className="text-[10.5px] text-[var(--muted)]">عيادة تستخدمه</div></div>
      <div className="hidden w-28 shrink-0 text-left sm:block"><div className="text-[13px] tabular-nums text-[var(--ink)]">{pr.latest !== null ? sar(pr.latest) : "—"}</div><div className="text-[10.5px] text-[var(--muted)]">آخر سعر</div></div>
      <Icon name="chevron" size={16} className={`shrink-0 text-[var(--muted)] transition ${open ? "rotate-180" : ""}`} />
    </button>
    {open && <div className="es-fade mb-3 grid gap-3 rounded-2xl bg-[var(--surface-2)] p-3 lg:grid-cols-2">
      <div>
        <div className="mb-1.5 text-[12px] font-medium text-[var(--muted)]">الأسعار المبلّغ عنها مقابل سعرنا (دون الضريبة)</div>
        <div className="grid grid-cols-3 gap-2 text-center">{([["الأحدث", pr.latest], ["الأدنى", pr.min], ["الوسيط", pr.median]] as const).map(([l, v]) =>
          <div key={l} className="rounded-xl bg-[var(--surface)] p-2"><div className="text-[10.5px] text-[var(--muted)]">{l}</div><div className="text-[13px] font-medium tabular-nums text-[var(--ink)]">{v !== null ? sar(v) : "—"}</div></div>)}</div>
        <div className="mt-1 text-[10.5px] text-[var(--muted)]">{pr.n ? `${pr.n} سعر في الفترة` : "لا أسعار في الفترة"}</div>
        {p.threatens.length > 0 ? <ul className="mt-2 space-y-1">{p.threatens.map(t => <li key={t.id} className="flex items-center justify-between gap-2 rounded-xl bg-[var(--surface)] px-3 py-1.5 text-[12.5px]">
          <span dir="auto">{t.name}</span><span className="tabular-nums">{t.price !== null ? sar(t.price) : <span className={INK.mute}>بلا سعر في دفترة</span>}
            {t.price !== null && pr.median !== null && <span className={`ms-2 text-[11px] font-semibold ${pr.median < t.price ? INK.bad : INK.ok}`} dir="ltr">{(d => d > 0 ? `+${d}%` : `${d}%`)(Math.round((pr.median - t.price) / t.price * 100))}</span>}</span>
        </li>)}</ul> : <p className="mt-2 text-[11.5px] text-[var(--muted)]">لم يُحدَّد المنتج الذي ينافسه في الكتالوج</p>}
        {p.cities.length > 0 && <div className="mt-2 flex flex-wrap gap-1">{p.cities.map(c => <Pill key={c.name}>{c.name} · {c.count}</Pill>)}</div>}
        {p.offers.length > 0 && <ul className="mt-2 space-y-1">{p.offers.map((o, i) => <li key={i} className="text-[12px] text-[var(--ink)]" dir="auto">{o.offer} <span className="text-[11px] text-[var(--muted)]">· {day(o.day)} · {o.rep}</span></li>)}</ul>}
      </div>
      <div>
        <div className="mb-1.5 text-[12px] font-medium text-[var(--muted)]">يستخدمه حاليًا ({p.using.length})</div>
        {!p.using.length ? <p className="text-[12px] text-[var(--muted)]">لا أطباء يستخدمونه حسب آخر تقرير</p>
          : <ul className="max-h-72 space-y-1 overflow-auto">{p.using.map(u => <li key={u.doctor_id}><Link href={`/doctors/${u.doctor_id}`} className="flex items-center gap-2 rounded-xl bg-[var(--surface)] px-3 py-2 hover:bg-[var(--surface-3)]">
            <div className="min-w-0 flex-1"><div className="truncate text-[12.5px] font-medium text-[var(--ink)]" dir="auto">{u.doctor}</div><div className="truncate text-[11px] text-[var(--muted)]" dir="auto">{[u.clinic_name, u.city].filter(Boolean).join(" · ")}</div></div>
            <div className="shrink-0 text-left text-[11px] text-[var(--muted)]"><div dir="auto">{u.rep}</div><div className="tabular-nums">{day(u.day)}</div></div>
          </Link></li>)}</ul>}
      </div>
    </div>}
  </li>;
}

/** Names reps typed that the catalog does not know: merge into a product (one click on the suggestion) or add as a new product. */
function UnknownNames({ rows, companies, products, onDone }: { rows: Unknown[]; companies: Array<{ id: string; name: string }>; products: Array<{ id: string; name: string; company: string }>; onDone: () => void }) {
  const toast = useToast();
  const [busy, setBusy] = useState(""); const [pick, setPick] = useState<Record<string, string>>({});
  async function resolve(u: Unknown, body: Record<string, unknown>) {
    setBusy(u.key); const r = await api("/api/competitors", { body: { action: "resolve", key: u.key, ...body } }); setBusy("");
    if (!r.ok) { toast(r.error, "error"); return; }
    toast(body.productId ? "دُمج الاسم وأُضيفت تقاريره" : "أُضيف المنتج إلى الكتالوج", "success"); onDone();
  }
  if (!rows.length) return null;
  return <section className="es-card !p-4">
    <div className="mb-2 flex items-baseline gap-2"><h3 className="es-card-title">أسماء بانتظار الإضافة</h3><span className="text-[12px] tabular-nums text-[var(--muted)]">{rows.length}</span></div>
    <ul className="divide-y divide-[var(--border)]">{rows.map(u => { const target = pick[u.key] || ""; return <li key={u.key} className="flex flex-wrap items-center gap-2 py-2.5">
      <div className="min-w-[10rem] flex-1"><div className="text-[13.5px] font-medium text-[var(--ink)]" dir="auto">{u.name}</div>
        <div className="text-[11px] text-[var(--muted)]" dir="auto">{u.mentions} ذكر · آخرها {day(u.last)} · {u.reps}</div></div>
      {u.suggestion && <button type="button" disabled={!!busy} onClick={() => void resolve(u, { productId: u.suggestion!.id })} className={ACCENT_SM}>دمج مع {u.suggestion.name}</button>}
      <select value={target} onChange={e => setPick({ ...pick, [u.key]: e.target.value })} aria-label={`إجراء ${u.name}`} className={`${FIELD_SM} max-w-52`}>
        <option value="">اختر…</option>
        <optgroup label="إضافة منتج جديد لدى">{companies.map(c => <option key={c.id} value={`c:${c.id}`}>{c.name}</option>)}</optgroup>
        <optgroup label="دمج مع منتج">{products.map(p => <option key={p.id} value={`p:${p.id}`}>{p.name} · {p.company}</option>)}</optgroup>
      </select>
      <button type="button" disabled={!target || !!busy} onClick={() => void resolve(u, target.startsWith("p:") ? { productId: target.slice(2) } : { companyId: target.slice(2), name: u.name, targets: [] })} className={SOFT_SM}>{busy === u.key ? "جارٍ الحفظ…" : "تنفيذ"}</button>
    </li>; })}</ul>
    {!companies.length && <p className="mt-2 text-[11.5px] text-[var(--muted)]">أضف شركة في الكتالوج لإضافة الأسماء الجديدة</p>}
  </section>;
}

/* ───────────────────────── catalog ───────────────────────── */

function CatalogEditor() {
  const toast = useToast();
  const [d, setD] = useState<CatalogView | null>(null); const [err, setErr] = useState("");
  const load = useCallback(async () => { const r = await api<CatalogView>("/api/competitors?view=catalog"); if (r.ok) { setD(r.data); setErr(""); } else setErr(r.error); }, []);
  useEffect(() => { void load(); }, [load]);
  async function save(body: Record<string, unknown>, ok: string) {
    const r = await api("/api/competitors", { body });
    if (!r.ok) { toast(r.error, "error"); return false; }
    toast(ok, "success"); void load(); return true;
  }
  if (err) return <Note tone="bad">{err}</Note>;
  if (!d) return <Shimmer n={2} h="h-40" />;
  const activeCompanies = d.companies.filter(c => c.active);
  return <>
    <section className="es-card !p-4">
      <div className="mb-3 flex flex-wrap items-center gap-2"><h3 className="es-card-title me-auto">الشركات المنافسة</h3><NameForm label="شركة جديدة" onSave={name => save({ action: "company", name }, "أُضيفت الشركة")} /></div>
      {!d.companies.length ? <Empty icon="flag" title="لا شركات بعد" /> : <ul className="flex flex-wrap gap-2">{d.companies.map(c =>
        <li key={c.id} className={`flex items-center gap-1.5 rounded-full py-1 pe-1 ps-3 text-[12.5px] ${c.active ? "bg-[var(--surface-2)] text-[var(--ink)]" : "bg-[var(--surface-2)] text-[var(--muted)] line-through"}`}>
          <span dir="auto">{c.name}</span><span className="tabular-nums text-[var(--muted)]">{c.products}</span>
          <button type="button" onClick={() => void save({ action: "company", id: c.id, name: c.name, active: !c.active }, c.active ? "أُوقفت الشركة" : "فُعّلت الشركة")} aria-label={c.active ? `إيقاف ${c.name}` : `تفعيل ${c.name}`} className="grid h-7 w-7 place-items-center rounded-full bg-[var(--surface)] text-[var(--muted)] hover:text-[var(--ink)]"><Icon name={c.active ? "pause" : "repeat"} size={13} /></button>
        </li>)}</ul>}
    </section>
    <section className="es-card !p-4">
      <h3 className="es-card-title mb-3">المنتجات المنافسة</h3>
      {activeCompanies.length > 0 && <ProductForm companies={activeCompanies} ours={d.ours} onSave={b => save({ action: "product", ...b }, "أُضيف المنتج")} />}
      {!d.products.length ? <Empty icon="products" title="لا منتجات منافسة بعد" /> : <div className="-mx-4 mt-3 overflow-x-auto px-4"><table className="w-full min-w-[620px] text-[13px] text-[var(--ink)]">
        <thead><tr className="border-b border-[var(--border)]"><th className={`${TH} text-right`}>المنتج</th><th className={`${TH} text-right`}>ينافس</th><th className={TH}>مرات الذكر</th><th className={TH} /></tr></thead>
        <tbody className="divide-y divide-[var(--border)]">{d.products.map(p => <ProductLine key={p.id} p={p} companies={activeCompanies} ours={d.ours} save={save} />)}</tbody>
      </table></div>}
    </section>
    <UnknownNames rows={d.unknown} companies={activeCompanies} products={d.products.filter(p => p.active)} onDone={() => void load()} />
  </>;
}

function NameForm({ label, onSave }: { label: string; onSave: (name: string) => Promise<boolean> }) {
  const [name, setName] = useState(""); const [busy, setBusy] = useState(false);
  return <form onSubmit={async e => { e.preventDefault(); setBusy(true); if (await onSave(name.trim())) setName(""); setBusy(false); }} className="flex gap-1.5">
    <input value={name} onChange={e => setName(e.target.value)} placeholder={label} aria-label={label} maxLength={80} className={`${FIELD_SM} w-44`} dir="auto" />
    <button type="submit" disabled={busy || name.trim().length < 2} className={ACCENT_SM}>إضافة</button>
  </form>;
}

type Ours = CatalogView["ours"];
function Targets({ ours, value, set }: { ours: Ours; value: string[]; set: (v: string[]) => void }) {
  return <div className="flex flex-wrap gap-1.5" role="group" aria-label="ينافس منتجاتنا">{ours.map(o => { const on = value.includes(o.id); return <button key={o.id} type="button" aria-pressed={on} onClick={() => set(on ? value.filter(x => x !== o.id) : [...value, o.id])}
    className={`rounded-full px-2.5 py-1 text-[11.5px] font-medium transition ${on ? "bg-[var(--accent)] text-[var(--accent-ink)]" : "bg-[var(--surface)] text-[var(--ink-soft)] ring-1 ring-[var(--border)] hover:bg-[var(--surface-3)]"}`} dir="auto">{o.name}</button>; })}</div>;
}

function ProductForm({ companies, ours, onSave, initial, onCancel }: { companies: Array<{ id: string; name: string }>; ours: Ours; onSave: (b: { companyId: string; name: string; targets: string[] }) => Promise<boolean>; initial?: { companyId: string; name: string; targets: string[] }; onCancel?: () => void }) {
  const [f, setF] = useState(initial || { companyId: companies[0]?.id || "", name: "", targets: [] as string[] }); const [busy, setBusy] = useState(false);
  return <form onSubmit={async e => { e.preventDefault(); setBusy(true); const ok = await onSave({ ...f, name: f.name.trim() }); setBusy(false); if (ok && !initial) setF({ ...f, name: "", targets: [] }); }} className="space-y-2 rounded-2xl bg-[var(--surface-2)] p-3">
    <div className="flex flex-wrap gap-2">
      <input value={f.name} onChange={e => setF({ ...f, name: e.target.value })} placeholder="اسم المنتج" aria-label="اسم المنتج" maxLength={80} className={`${FIELD_SM} min-w-40 flex-1 !bg-[var(--surface)]`} dir="auto" />
      <select value={f.companyId} onChange={e => setF({ ...f, companyId: e.target.value })} aria-label="الشركة" className={`${FIELD_SM} !bg-[var(--surface)]`}>{companies.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}</select>
      <button type="submit" disabled={busy || f.name.trim().length < 2 || !f.companyId} className={ACCENT_SM}>{initial ? "حفظ" : "إضافة"}</button>
      {onCancel && <button type="button" onClick={onCancel} className={SOFT_SM}>إلغاء</button>}
    </div>
    <div><div className="mb-1 text-[11.5px] text-[var(--muted)]">ينافس</div><Targets ours={ours} value={f.targets} set={targets => setF({ ...f, targets })} /></div>
  </form>;
}

function ProductLine({ p, companies, ours, save }: { p: CatalogView["products"][number]; companies: Array<{ id: string; name: string }>; ours: Ours; save: (b: Record<string, unknown>, ok: string) => Promise<boolean> }) {
  const [edit, setEdit] = useState(false);
  if (edit) return <tr><td colSpan={4} className="py-2"><ProductForm companies={companies.some(c => c.id === p.company_id) ? companies : [{ id: p.company_id, name: p.company }, ...companies]} ours={ours}
    initial={{ companyId: p.company_id, name: p.name, targets: p.targets }} onCancel={() => setEdit(false)}
    onSave={async b => { const ok = await save({ action: "product", id: p.id, ...b }, "حُفظ المنتج"); if (ok) setEdit(false); return ok; }} /></td></tr>;
  const names = p.targets.map(t => ours.find(o => o.id === t)?.name).filter(Boolean);
  return <tr className={p.active ? "" : "opacity-55"}>
    <td className={TD}><div className="font-medium" dir="auto">{p.name}</div><div className="text-[11px] text-[var(--muted)]" dir="auto">{p.company}{p.active ? "" : " · موقوف"}</div></td>
    <td className={`${TD} text-[12px]`} dir="auto">{names.length ? names.join("، ") : <span className={INK.mute}>—</span>}</td>
    <td className={`${TD} text-center tabular-nums`}>{p.mentions}</td>
    <td className={`${TD} whitespace-nowrap text-left`}>
      <button type="button" onClick={() => setEdit(true)} aria-label={`تعديل ${p.name}`} className="es-iconbtn es-iconbtn-sm"><Icon name="pen" size={14} /></button>
      <button type="button" onClick={() => void save({ action: "product", id: p.id, companyId: p.company_id, name: p.name, targets: p.targets, active: !p.active }, p.active ? "أُوقف المنتج" : "فُعّل المنتج")} aria-label={p.active ? `إيقاف ${p.name}` : `تفعيل ${p.name}`} className="es-iconbtn es-iconbtn-sm ms-1"><Icon name={p.active ? "pause" : "repeat"} size={14} /></button>
    </td>
  </tr>;
}
