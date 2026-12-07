"use client";
import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { api } from "@/lib/api";
import { num } from "@/lib/fmt";
import { EVIDENCE, FIELDS, wordDiff, type Avoid, type Claim, type EvidenceLevel, type KnownUser, type Proposed, type Source } from "@/lib/competitor-profiles-core";
import type { ProfileCard, ProfilesView, ProposalsView } from "@/lib/competitor-profiles";
import { useToast } from "@/components/Toast";
import { Icon } from "@/components/Icon";
import { BattleCard, EvidencePill, longDay, OurProfileCard, priceRange, SourceLinks, type OurProfile } from "@/components/BattleCard";
import { ACCENT_SM, AREA, DANGER_SM, Empty, FIELD_SM, INK, LABEL, Note, Pill, SEG, SEG_BTN, Shimmer, SOFT_SM } from "@/components/ui";
import { day, Fig, PERIOD_AR, PERIODS, PricesVsOurs, Trend } from "./competitor-ui";

/**
 * «الملفات»: each competitor product's profile with the live field data and «فرص» (clinics to win back), our products'
 * profiles, and «تحديثات مقترحة» from the monthly research. The owner edits in place; the sales manager reads.
 */
export default function CompetitorProfiles({ owner, proposals, setProposals }: { owner: boolean; proposals: boolean; setProposals: (v: boolean) => void }) {
  const [days, setDays] = useState(90);
  const [d, setD] = useState<ProfilesView | null>(null); const [err, setErr] = useState("");
  const [sel, setSel] = useState<string | null>(null); const [shown, setShown] = useState(false);
  const load = useCallback(async () => { const r = await api<ProfilesView>(`/api/competitors/profiles?days=${days}`); if (r.ok) { setD(r.data); setErr(""); } else setErr(r.error); }, [days]);
  useEffect(() => { void load(); }, [load]);
  useEffect(() => { const id = new URLSearchParams(window.location.search).get("id"); if (id) { setSel(id); setShown(true); } }, []);
  const pick = (id: string) => { setSel(id); setShown(true); window.scrollTo({ top: 0, behavior: "smooth" }); };
  if (proposals) return <Proposals owner={owner} onBack={() => { setProposals(false); void load(); }} />;
  if (err) return <Note tone="bad">{err}</Note>;
  if (!d) return <Shimmer n={2} h="h-48" />;
  const current = sel || d.cards.find(c => c.profile)?.id || d.cards[0]?.id || null;
  const card = d.cards.find(c => c.id === current), our = d.ours.find(o => `our:${o.id}` === current);
  return <>
    <div className="es-card flex flex-wrap items-center justify-between gap-2 !p-3">
      <button type="button" onClick={() => setProposals(true)} className={d.pending ? ACCENT_SM : SOFT_SM}><Icon name="sparkle" size={15} />تحديثات مقترحة{d.pending > 0 && <span className="tabular-nums">· {d.pending}</span>}</button>
      <div className={`${SEG} !h-9`}>{PERIODS.map(p => <button key={p} type="button" aria-pressed={days === p} onClick={() => setDays(p)} className={`${SEG_BTN} whitespace-nowrap px-3`}>{PERIOD_AR[p]}</button>)}</div>
    </div>
    <div className="grid items-start gap-3 lg:grid-cols-[280px_minmax(0,1fr)]">
      <nav aria-label="الملفات" className={`es-card !p-2 lg:sticky lg:top-3 ${shown ? "hidden lg:block" : ""}`}>
        <div className="px-2 pb-1 pt-1.5 text-[11.5px] font-semibold text-[var(--muted)]">المنتجات المنافسة</div>
        <ul>{d.cards.map(c => <li key={c.id}><button type="button" onClick={() => pick(c.id)} aria-current={c.id === current} className="flex w-full items-center gap-2 rounded-xl px-2.5 py-2 text-right transition hover:bg-[var(--surface-2)] aria-[current=true]:bg-[var(--surface-2)]">
          <div className="min-w-0 flex-1"><div className="truncate text-[13px] font-medium text-[var(--ink)]" dir="auto">{c.name}</div>
            <div className="truncate text-[11px] text-[var(--muted)]" dir="auto">{c.profile ? `الأدلة: ${EVIDENCE[c.profile.evidence_level]}` : "بلا ملف"}{c.live ? ` · ${c.live.mentions} ذكر` : ""}</div></div>
          {c.pending > 0 && <span className="grid h-5 min-w-5 place-items-center rounded-full bg-[var(--accent)] px-1 text-[10.5px] font-semibold tabular-nums text-[var(--accent-ink)]" aria-label={`${c.pending} تحديث مقترح`}>{c.pending}</span>}
        </button></li>)}</ul>
        <div className="mt-1 border-t border-[var(--border)] px-2 pb-1 pt-2.5 text-[11.5px] font-semibold text-[var(--muted)]">منتجاتنا</div>
        <ul>{d.ours.map(o => <li key={o.id}><button type="button" onClick={() => pick(`our:${o.id}`)} aria-current={`our:${o.id}` === current} className="flex w-full items-center gap-2 rounded-xl px-2.5 py-2 text-right transition hover:bg-[var(--surface-2)] aria-[current=true]:bg-[var(--surface-2)]">
          <div className="min-w-0 flex-1"><div className="truncate text-[13px] font-medium text-[var(--ink)]" dir="auto">{o.name}</div><div className="truncate text-[11px] text-[var(--muted)]">{o.profile ? `الأدلة: ${EVIDENCE[o.profile.evidence_level]}` : "بلا ملف"}{o.rep ? ` · ${o.rep}` : ""}</div></div>
        </button></li>)}</ul>
      </nav>
      <div className={`es-card min-w-0 !p-4 ${shown ? "" : "hidden lg:block"}`}>
        <button type="button" onClick={() => setShown(false)} className={`${SOFT_SM} mb-3 lg:hidden`}>→ كل الملفات</button>
        {card ? <CompetitorDetail key={card.id} c={card} ours={d.ours} owner={owner} onSaved={() => void load()} onProposals={() => setProposals(true)} />
          : our ? <OurDetail key={our.id} o={our} owner={owner} onSaved={() => void load()} />
          : <Empty icon="flag" title="لا منتجات منافسة في الكتالوج" />}
      </div>
    </div>
  </>;
}

/* ───── a competitor: live data, «فرص», the card, inline edit ───── */

function CompetitorDetail({ c, ours, owner, onSaved, onProposals }: { c: ProfileCard; ours: ProfilesView["ours"]; owner: boolean; onSaved: () => void; onProposals: () => void }) {
  const [edit, setEdit] = useState(false);
  if (edit) return <ProfileEditor c={c} ours={ours} onDone={saved => { setEdit(false); if (saved) onSaved(); }} />;
  const live = <>
    {c.pending > 0 && <button type="button" onClick={onProposals} className="flex w-full items-center gap-2 rounded-2xl bg-[color-mix(in_oklab,var(--accent)_14%,transparent)] px-3 py-2 text-right text-[12.5px] text-[var(--ink)]"><Icon name="sparkle" size={15} />{c.pending} من التحديثات المقترحة بانتظار المراجعة<Icon name="chevron-left" size={14} className="ms-auto" /></button>}
    <LiveBlock c={c} />
    <Opportunities c={c} />
  </>;
  return <div className="space-y-3">
    {owner && <div className="flex justify-end"><button type="button" onClick={() => setEdit(true)} className={SOFT_SM}><Icon name="edit" size={14} />{c.profile ? "تعديل الملف" : "إنشاء الملف"}</button></div>}
    {c.profile ? <BattleCard name={c.name} company={c.company} p={c.profile} points={c.points} known={null} live={live} />
      : <div className="space-y-4"><header><h3 className="text-[17px] font-semibold text-[var(--ink)]" dir="auto">{c.name}</h3><div className="text-[12px] text-[var(--muted)]" dir="auto">{c.company}</div></header>{live}<Empty icon="flag" title="لا ملف لهذا المنتج بعد" /></div>}
  </div>;
}

/** The field data of the period: mentions, clinics using it, prices against ours, offers. */
function LiveBlock({ c }: { c: ProfileCard }) {
  const l = c.live;
  if (!l) return <p className="rounded-2xl bg-[var(--surface-2)] px-3 py-2.5 text-[12.5px] text-[var(--muted)]">لم يذكره المندوبون في هذه الفترة</p>;
  return <div className="grid gap-3 rounded-2xl bg-[var(--surface-2)] p-3 lg:grid-cols-2">
    <div className="space-y-3">
      <div className="grid grid-cols-2 gap-3">
        <Fig label="مرات الذكر" v={num(l.mentions)} sub={<span className="inline-flex items-center gap-1">مقابل الفترة السابقة <Trend t={l.trend} /></span>} />
        <Fig label="عيادات تستخدمه" v={num(l.clinics)} tone={l.clinics ? INK.bad : undefined} />
      </div>
      {l.offers.length > 0 && <div><div className="mb-1 text-[12px] font-medium text-[var(--muted)]">العروض المبلّغ عنها</div>
        <ul className="space-y-1">{l.offers.map((o, i) => <li key={i} className="text-[12px] text-[var(--ink)]" dir="auto">{o.offer} <span className="text-[11px] text-[var(--muted)]">· {day(o.day)} · {o.rep}</span></li>)}</ul></div>}
    </div>
    <div><PricesVsOurs prices={l.prices} threatens={l.threatens} /></div>
  </div>;
}

/** «فرص»: clinics using it (field reports and public sources), with the rep responsible for our competing product and the last visit. */
function Opportunities({ c }: { c: ProfileCard }) {
  return <section>
    <div className="mb-1.5 flex flex-wrap items-baseline justify-between gap-2">
      <h4 className="text-[14px] font-semibold text-[var(--ink)]">فرص <span className="text-[12px] font-normal tabular-nums text-[var(--muted)]">{c.opportunities.length}</span></h4>
      <span className="text-[11.5px] text-[var(--muted)]" dir="auto">{c.owners.length ? `المسؤول: ${c.owners.join("، ")}` : "لا مندوب مسؤول عن منتجاتنا المنافسة له"}</span>
    </div>
    {!c.opportunities.length ? <p className="text-[12px] text-[var(--muted)]">لا عيادات معروفة تستخدمه بعد</p>
      : <ul className="divide-y divide-[var(--border)] rounded-2xl ring-1 ring-[var(--border)]">{c.opportunities.map(o => <li key={o.key} className="flex flex-wrap items-center gap-x-3 gap-y-1 px-3 py-2">
        <div className="min-w-[10rem] flex-1">
          {o.doctor_id ? <Link href={`/doctors/${o.doctor_id}`} className="text-[13px] font-medium text-[var(--ink)] hover:underline" dir="auto">{o.name}</Link> : <span className="text-[13px] font-medium text-[var(--ink)]" dir="auto">{o.name}</span>}
          {o.city && <span className="text-[11.5px] text-[var(--muted)]" dir="auto"> · {o.city}</span>}
          <div className="mt-0.5 flex flex-wrap items-center gap-1.5">
            {o.field && <Pill tone="bad" className="!py-0 !text-[10.5px]">يستخدمه حسب الميدان{o.field.doctors > 1 ? ` · ${o.field.doctors} أطباء` : ""}</Pill>}
            {o.public && <Pill className="!py-0 !text-[10.5px]">مصدر عام</Pill>}
            {o.public && <SourceLinks urls={[o.public.url]} />}
            {!o.clinic_id && o.public && <span className="text-[10.5px] text-[var(--muted)]">غير موجودة في التطبيق</span>}
          </div>
        </div>
        <div className="shrink-0 text-left text-[11.5px] text-[var(--muted)]">{o.last_visit ? <><div>آخر زيارة {day(o.last_visit.day)}</div><div dir="auto">{o.last_visit.rep}</div></> : o.clinic_id ? "لم تُزر" : ""}</div>
      </li>)}</ul>}
  </section>;
}

/* ───── editors ───── */

type Row<T> = T & { k: number };
let seq = 0;
const keyed = <T,>(xs: T[]): Row<T>[] => xs.map(x => ({ ...x, k: ++seq }));
const unkey = <T,>(xs: Row<T>[]): T[] => xs.map(({ k: _, ...x }) => x as T);
const urlsIn = (s: string) => s.split(/\s+/);
const urlsOut = (xs: string[]) => xs.map(u => u.trim()).filter(Boolean);

/** A list the owner edits: each row in its own box with a remove button, and «إضافة» at the end. */
function ListEdit<T>({ title, items, set, blank, row, add = "إضافة" }: { title: string; items: Row<T>[]; set: (v: Row<T>[]) => void; blank: () => T; row: (x: Row<T>, put: (p: Partial<T>) => void) => React.ReactNode; add?: string }) {
  return <fieldset className="space-y-1.5">
    <legend className={LABEL}>{title} <span className="tabular-nums">({items.length})</span></legend>
    {items.map(x => <div key={x.k} className="flex items-start gap-2 rounded-2xl bg-[var(--surface-2)] p-2">
      <div className="min-w-0 flex-1 space-y-1.5">{row(x, p => set(items.map(y => y.k === x.k ? { ...y, ...p } : y)))}</div>
      <button type="button" onClick={() => set(items.filter(y => y.k !== x.k))} aria-label="حذف" className="es-iconbtn es-iconbtn-sm shrink-0"><Icon name="trash" size={14} /></button>
    </div>)}
    <button type="button" onClick={() => set([...items, { ...blank(), k: ++seq }])} className={`${SOFT_SM} !h-8`}>+ {add}</button>
  </fieldset>;
}

const IN = `${FIELD_SM} w-full !bg-[var(--surface)]`;
const TA = `${AREA} !bg-[var(--surface)] !py-2 !text-[13px]`;

function Verified({ on, set }: { on: boolean; set: (v: boolean) => void }) {
  return <button type="button" aria-pressed={on} onClick={() => set(!on)} className={`shrink-0 rounded-full px-2.5 py-1 text-[11px] font-medium transition ${on ? "bg-[var(--accent)] text-[var(--accent-ink)]" : "bg-[color-mix(in_oklab,var(--warn)_16%,transparent)] text-[var(--warn)]"}`}>{on ? "موثّق بمصدر" : "غير مؤكد"}</button>;
}
const claimRow = <T extends Claim>(x: T, put: (p: Partial<T>) => void) => <>
  <textarea value={x.text} onChange={e => put({ text: e.target.value } as Partial<T>)} rows={2} aria-label="النص" className={TA} dir="auto" />
  <div className="flex items-center gap-2"><Verified on={x.verified} set={v => put({ verified: v } as Partial<T>)} />
    <input value={x.urls.join(" ")} onChange={e => put({ urls: urlsIn(e.target.value) } as Partial<T>)} placeholder="روابط المصادر (مسافة بين كل رابطين)" aria-label="روابط المصادر" className={IN} dir="ltr" /></div>
</>;
const avoidRow = (x: Avoid, put: (p: Partial<Avoid>) => void) => <>
  <input value={x.text} onChange={e => put({ text: e.target.value })} placeholder="العبارة" aria-label="العبارة" className={IN} dir="auto" />
  <input value={x.why} onChange={e => put({ why: e.target.value })} placeholder="السبب" aria-label="السبب" className={IN} dir="auto" />
</>;
const sourceRow = (x: Source, put: (p: Partial<Source>) => void) => <div className="grid gap-1.5 sm:grid-cols-2">
  <input value={x.title} onChange={e => put({ title: e.target.value })} placeholder="العنوان" aria-label="عنوان المصدر" className={IN} dir="auto" />
  <input value={x.url} onChange={e => put({ url: e.target.value })} placeholder="https://" aria-label="رابط المصدر" className={IN} dir="ltr" />
</div>;
const blankClaim = (): Claim => ({ text: "", verified: false, urls: [] });
const cleanClaims = <T extends Claim>(xs: Row<T>[]) => unkey(xs).map(c => ({ ...c, urls: urlsOut(c.urls) }));

function LevelPicker({ v, set }: { v: EvidenceLevel; set: (v: EvidenceLevel) => void }) {
  return <div className={`${SEG} !h-9`} role="group" aria-label="قوة الأدلة">{(Object.keys(EVIDENCE) as EvidenceLevel[]).map(l => <button key={l} type="button" aria-pressed={v === l} onClick={() => set(l)} className={`${SEG_BTN} px-2.5`}>{EVIDENCE[l]}</button>)}</div>;
}

function Text({ label, v, set, rows = 3 }: { label: string; v: string; set: (v: string) => void; rows?: number }) {
  return <label className="block"><span className={LABEL}>{label}</span><textarea value={v} onChange={e => set(e.target.value)} rows={rows} className={`${AREA} !text-[13px]`} dir="auto" /></label>;
}

function useSave(onDone: (saved: boolean) => void) {
  const toast = useToast(); const [busy, setBusy] = useState(false);
  return { busy, save: async (body: unknown) => {
    setBusy(true); const r = await api("/api/competitors/profiles", { body }); setBusy(false);
    if (!r.ok) { toast(r.error, "error"); return; }
    toast("حُفظ الملف", "success"); onDone(true);
  } };
}

function EditorBar({ title, busy, onCancel }: { title: string; busy: boolean; onCancel: () => void }) {
  return <div className="sticky top-0 z-10 -mx-4 -mt-4 mb-1 flex items-center gap-2 rounded-t-[inherit] border-b border-[var(--border)] bg-[var(--surface)] px-4 py-3">
    <b className="me-auto truncate text-[15px] font-semibold text-[var(--ink)]" dir="auto">{title}</b>
    <button type="button" onClick={onCancel} className={SOFT_SM}>إلغاء</button>
    <button type="submit" disabled={busy} className={ACCENT_SM}>{busy ? "جارٍ الحفظ…" : "حفظ"}</button>
  </div>;
}

function ProfileEditor({ c, ours, onDone }: { c: ProfileCard; ours: ProfilesView["ours"]; onDone: (saved: boolean) => void }) {
  const p = c.profile;
  const [f, setF] = useState({
    what_it_is: p?.what_it_is || "", mechanism: p?.mechanism || "", evidence_level: p?.evidence_level || "none" as EvidenceLevel, evidence: p?.evidence || "", sessions: p?.sessions || "",
    price_text: p?.price_text || "", price_min: p?.price_min?.toString() || "", price_max: p?.price_max?.toString() || "", presence: p?.presence || "", regulatory: p?.regulatory || "",
  });
  const [strengths, setStrengths] = useState(keyed(p?.strengths || []));
  const [weaknesses, setWeaknesses] = useState(keyed(p?.weaknesses || []));
  const [avoid, setAvoid] = useState(keyed(p?.avoid || []));
  const [sources, setSources] = useState(keyed(p?.sources || []));
  const [points, setPoints] = useState(keyed(c.points.map(x => ({ productId: x.product_id, text: x.text, verified: x.verified, urls: x.urls }))));
  const [known, setKnown] = useState(keyed<KnownUser>(c.known));
  const { busy, save } = useSave(onDone);
  const put = (k: keyof typeof f) => (v: string) => setF({ ...f, [k]: v });
  const price = (s: string) => s.trim() === "" ? null : Number(s);
  return <form className="space-y-4" onSubmit={e => { e.preventDefault(); void save({ kind: "competitor", id: c.id, profile: {
    ...f, price_min: price(f.price_min), price_max: price(f.price_max),
    strengths: cleanClaims(strengths), weaknesses: cleanClaims(weaknesses), avoid: unkey(avoid), sources: unkey(sources), talking_points: cleanClaims(points), known_users: unkey(known),
  } }); }}>
    <EditorBar title={c.name} busy={busy} onCancel={() => onDone(false)} />
    <div className="grid gap-3 lg:grid-cols-2">
      <Text label="ما هو" v={f.what_it_is} set={put("what_it_is")} />
      <Text label="آلية العمل" v={f.mechanism} set={put("mechanism")} />
    </div>
    <div><span className={LABEL}>قوة الأدلة</span><LevelPicker v={f.evidence_level} set={v => setF({ ...f, evidence_level: v })} /></div>
    <Text label="الأدلة" v={f.evidence} set={put("evidence")} />
    <div className="grid gap-3 lg:grid-cols-2">
      <Text label="عدد الجلسات" v={f.sessions} set={put("sessions")} rows={2} />
      <div className="space-y-1.5">
        <Text label="نطاق السعر" v={f.price_text} set={put("price_text")} rows={2} />
        <div className="flex items-center gap-2 text-[12px] text-[var(--muted)]">
          <input value={f.price_min} onChange={e => put("price_min")(e.target.value)} inputMode="decimal" placeholder="من" aria-label="أدنى سعر" className={`${FIELD_SM} w-24`} dir="ltr" />–
          <input value={f.price_max} onChange={e => put("price_max")(e.target.value)} inputMode="decimal" placeholder="إلى" aria-label="أعلى سعر" className={`${FIELD_SM} w-24`} dir="ltr" />ر.س للجلسة
        </div>
      </div>
    </div>
    <div className="grid gap-3 lg:grid-cols-2">
      <Text label="الوجود في السعودية والشرقية (الوكيل)" v={f.presence} set={put("presence")} />
      <Text label="الوضع التنظيمي" v={f.regulatory} set={put("regulatory")} />
    </div>
    <ListEdit title="كيف نرد" items={points} set={setPoints} add="نقطة رد" blank={() => ({ productId: ours[0]?.id || "", ...blankClaim() })} row={(x, p) => <>
      <select value={x.productId} onChange={e => p({ productId: e.target.value })} aria-label="منتجنا" className={`${FIELD_SM} !bg-[var(--surface)]`}>{ours.map(o => <option key={o.id} value={o.id}>{o.name}</option>)}</select>
      {claimRow(x, p)}
    </>} />
    <div className="grid gap-3 lg:grid-cols-2">
      <ListEdit title="نقاط القوة" items={strengths} set={setStrengths} blank={blankClaim} row={claimRow} />
      <ListEdit title="نقاط الضعف" items={weaknesses} set={setWeaknesses} blank={blankClaim} row={claimRow} />
    </div>
    <ListEdit title="عبارات لا تُستخدم" items={avoid} set={setAvoid} blank={() => ({ text: "", why: "" })} row={avoidRow} />
    <ListEdit title="عيادات معروفة تستخدمه (مصادر عامة)" items={known} set={setKnown} add="عيادة" blank={(): KnownUser => ({ name_ar: "", name_en: "", city_ar: "", city_en: "", note: "", url: "" })} row={(x, p) => <>
      <div className="grid gap-1.5 sm:grid-cols-2">
        <input value={x.name_ar} onChange={e => p({ name_ar: e.target.value })} placeholder="الاسم بالعربية" aria-label="اسم العيادة بالعربية" className={IN} dir="auto" />
        <input value={x.name_en} onChange={e => p({ name_en: e.target.value })} placeholder="Name in English" aria-label="اسم العيادة بالإنجليزية" className={IN} dir="ltr" />
        <input value={x.city_ar} onChange={e => p({ city_ar: e.target.value })} placeholder="المدينة" aria-label="المدينة بالعربية" className={IN} dir="auto" />
        <input value={x.city_en} onChange={e => p({ city_en: e.target.value })} placeholder="City" aria-label="المدينة بالإنجليزية" className={IN} dir="ltr" />
      </div>
      <input value={x.note} onChange={e => p({ note: e.target.value })} placeholder="ملاحظة" aria-label="ملاحظة" className={IN} dir="auto" />
      <input value={x.url} onChange={e => p({ url: e.target.value })} placeholder="https://" aria-label="رابط المصدر" className={IN} dir="ltr" />
    </>} />
    <ListEdit title="المصادر" items={sources} set={setSources} add="مصدر" blank={() => ({ title: "", url: "" })} row={sourceRow} />
  </form>;
}

/* ───── our product ───── */

function OurDetail({ o, owner, onSaved }: { o: ProfilesView["ours"][number]; owner: boolean; onSaved: () => void }) {
  const [edit, setEdit] = useState(false);
  if (edit) return <OurEditor o={o} onDone={saved => { setEdit(false); if (saved) onSaved(); }} />;
  return <div className="space-y-3">
    {owner && <div className="flex justify-end"><button type="button" onClick={() => setEdit(true)} className={SOFT_SM}><Icon name="edit" size={14} />{o.profile ? "تعديل الملف" : "إنشاء الملف"}</button></div>}
    {o.profile ? <OurProfileCard name={o.name} p={o.profile as OurProfile} /> : <><h3 className="text-[16px] font-semibold text-[var(--ink)]" dir="auto">{o.name}</h3><Empty icon="products" title="لا ملف لهذا المنتج بعد" /></>}
  </div>;
}

function OurEditor({ o, onDone }: { o: ProfilesView["ours"][number]; onDone: (saved: boolean) => void }) {
  const p = o.profile;
  const [f, setF] = useState({ what_it_is: p?.what_it_is || "", evidence_level: p?.evidence_level || "none" as EvidenceLevel, evidence: p?.evidence || "" });
  const [allowed, setAllowed] = useState(keyed(p?.allowed || []));
  const [avoid, setAvoid] = useState(keyed(p?.avoid || []));
  const [gaps, setGaps] = useState(keyed((p?.gaps || []).map(text => ({ text }))));
  const [sources, setSources] = useState(keyed(p?.sources || []));
  const { busy, save } = useSave(onDone);
  return <form className="space-y-4" onSubmit={e => { e.preventDefault(); void save({ kind: "ours", id: o.id, profile: {
    ...f, allowed: cleanClaims(allowed), avoid: unkey(avoid), gaps: unkey(gaps).map(g => g.text), sources: unkey(sources),
  } }); }}>
    <EditorBar title={o.name} busy={busy} onCancel={() => onDone(false)} />
    <Text label="ما هو" v={f.what_it_is} set={v => setF({ ...f, what_it_is: v })} />
    <div><span className={LABEL}>قوة الأدلة</span><LevelPicker v={f.evidence_level} set={v => setF({ ...f, evidence_level: v })} /></div>
    <Text label="الأدلة" v={f.evidence} set={v => setF({ ...f, evidence: v })} />
    <div className="grid gap-3 lg:grid-cols-2">
      <ListEdit title="ما يُقال" items={allowed} set={setAllowed} blank={blankClaim} row={claimRow} />
      <ListEdit title="ما لا يُقال" items={avoid} set={setAvoid} blank={() => ({ text: "", why: "" })} row={avoidRow} />
    </div>
    <ListEdit title="فجوات معروفة" items={gaps} set={setGaps} add="فجوة" blank={() => ({ text: "" })} row={(x, p) => <input value={x.text} onChange={e => p({ text: e.target.value })} aria-label="الفجوة" className={IN} dir="auto" />} />
    <ListEdit title="المصادر" items={sources} set={setSources} add="مصدر" blank={() => ({ title: "", url: "" })} row={sourceRow} />
  </form>;
}

/* ───── «تحديثات مقترحة» ───── */

const RUN_STATUS: Record<string, [string, "ok" | "warn" | "bad" | "mute"]> = { done: ["اكتمل", "ok"], running: ["جارٍ", "warn"], skipped: ["لم يُشغَّل", "mute"], failed: ["تعذّر", "bad"] };

function Proposals({ owner, onBack }: { owner: boolean; onBack: () => void }) {
  const toast = useToast();
  const [d, setD] = useState<ProposalsView | null>(null); const [err, setErr] = useState(""); const [busy, setBusy] = useState("");
  const load = useCallback(async () => { const r = await api<ProposalsView>("/api/competitors/proposals"); if (r.ok) { setD(r.data); setErr(""); } else setErr(r.error); }, []);
  useEffect(() => { void load(); }, [load]);
  async function decide(id: string, accept: boolean) {
    setBusy(id); const r = await api<{ changed: boolean }>("/api/competitors/proposals", { body: { id, accept } }); setBusy("");
    if (!r.ok) { toast(r.error, "error"); return; }
    toast(accept ? (r.data.changed ? "اعتُمد التحديث في الملف" : "اعتُمد؛ الملف يتضمن هذا التحديث") : "رُفض الاقتراح", "success"); void load();
  }
  async function run() {
    setBusy("run"); const r = await api("/api/competitors/research", { method: "POST" }); setBusy("");
    if (!r.ok) { toast(r.error, "error"); return; }
    toast("بدأ البحث؛ تظهر نتيجته هنا عند اكتماله", "success"); void load();
  }
  const last = d?.runs[0];
  const groups = d ? [...new Set(d.proposals.map(p => p.competitor_id))].map(id => d.proposals.filter(p => p.competitor_id === id)) : [];
  return <div className="space-y-3">
    <div className="es-card flex flex-wrap items-center gap-2 !p-3">
      <button type="button" onClick={onBack} className={SOFT_SM}>→ الملفات</button>
      <h3 className="es-card-title me-auto">تحديثات مقترحة</h3>
      <button type="button" onClick={() => void load()} aria-label="تحديث" className="es-iconbtn es-iconbtn-sm"><Icon name="repeat" size={14} /></button>
      {owner && <button type="button" disabled={busy === "run" || last?.status === "running"} onClick={() => void run()} className={ACCENT_SM}><Icon name="search" size={14} />تشغيل البحث الآن</button>}
    </div>
    {err && <Note tone="bad">{err}</Note>}
    {!d ? <Shimmer n={2} h="h-28" /> : <>
      <section className="es-card !p-4">
        <div className="mb-2 flex flex-wrap items-baseline justify-between gap-2"><h4 className="text-[14px] font-semibold text-[var(--ink)]">آخر تشغيل</h4><span className="text-[11.5px] text-[var(--muted)]">شهريًا في اليوم الثالث، الساعة 3:20 فجرًا</span></div>
        {!last ? <p className="text-[12.5px] text-[var(--muted)]">لم يُشغَّل البحث بعد</p> : <>
          <div className="flex flex-wrap items-center gap-2 text-[12.5px] text-[var(--ink)]">
            <Pill tone={RUN_STATUS[last.status]?.[1] || "mute"}>{RUN_STATUS[last.status]?.[0] || last.status}</Pill>
            <span>{last.trigger === "owner" ? "تشغيل يدوي" : "التشغيل الشهري"} · {longDay(last.started_at)}</span>
          </div>
          {last.reason && <Note tone={last.status === "failed" ? "bad" : "warn"} className="mt-2">{last.reason}</Note>}
          {last.status === "done" && <div className="mt-3 grid grid-cols-2 gap-3 sm:grid-cols-4">
            <Fig label="منتجات رُوجعت" v={num(last.competitors)} /><Fig label="اقتراحات" v={num(last.proposals)} />
            <Fig label="عمليات بحث" v={num(last.searches)} /><Fig label="الرموز (إدخال / إخراج)" v={`${num(last.input_tokens)} / ${num(last.output_tokens)}`} />
          </div>}
          {last.errors.length > 0 && last.status !== "failed" && <ul className="mt-2 space-y-0.5 text-[11.5px] text-[var(--muted)]">{last.errors.map((e, i) => <li key={i} dir="auto"><b className="font-medium">{e.name}</b>: {e.error}</li>)}</ul>}
        </>}
      </section>
      {!groups.length ? <section className="es-card"><Empty icon="check" title="لا تحديثات بانتظار المراجعة" /></section>
        : groups.map(g => <section key={g[0].competitor_id} className="es-card !p-4">
          <h4 className="mb-2 text-[15px] font-semibold text-[var(--ink)]" dir="auto">{g[0].name}</h4>
          <ul className="space-y-2">{g.map(p => <li key={p.id} className="rounded-2xl bg-[var(--surface-2)] p-3">
            <div className="mb-1 flex flex-wrap items-center justify-between gap-2"><b className="text-[13px] font-semibold text-[var(--ink)]">{FIELDS[p.field]}</b><span className="text-[11px] text-[var(--muted)]">{day(p.created_at)}</span></div>
            {p.summary && <p className="mb-2 text-[12.5px] text-[var(--ink-soft)]" dir="auto">{p.summary}</p>}
            <Change before={p.current} after={p.proposed} />
            <div className="mt-2 flex flex-wrap items-center gap-x-2 gap-y-1"><span className="text-[11px] text-[var(--muted)]">المصادر:</span>{p.sources.map(s => <a key={s.url} href={s.url} target="_blank" rel="noopener noreferrer" className="text-[11.5px] text-[var(--accent-text)] underline-offset-2 hover:underline" dir="auto">{s.title}</a>)}</div>
            {owner && <div className="mt-2.5 flex gap-2">
              <button type="button" disabled={!!busy} onClick={() => void decide(p.id, true)} className={ACCENT_SM}><Icon name="check" size={14} />اعتماد</button>
              <button type="button" disabled={!!busy} onClick={() => void decide(p.id, false)} className={DANGER_SM}><Icon name="x" size={14} />رفض</button>
            </div>}
          </li>)}</ul>
        </section>)}
    </>}
  </div>;
}

/** The change of one field: a word diff of the text, the price range or evidence level before → after, or the new clinics. */
function Change({ before, after }: { before: Proposed; after: Proposed }) {
  if (after.field === "clinics") return <ul className="space-y-1">{after.clinics.map(c => <li key={`${c.name_ar}|${c.city_ar}`} className="rounded-xl bg-[color-mix(in_oklab,var(--accent)_12%,transparent)] px-3 py-1.5 text-[12.5px] text-[var(--ink)]" dir="auto">
    + {c.name_ar}{c.city_ar && <span className="text-[var(--muted)]"> · {c.city_ar}</span>}{c.note && <div className="text-[11.5px] text-[var(--muted)]">{c.note}</div>}</li>)}</ul>;
  const b = before as Exclude<Proposed, { field: "clinics" }>;
  return <div className="space-y-2">
    {after.field === "price" && b.field === "price" && priceRange(b.min, b.max) !== priceRange(after.min, after.max) && <div className="flex items-center gap-2 text-[12.5px] tabular-nums">
      <span className="text-[var(--muted)] line-through">{priceRange(b.min, b.max) || "بلا نطاق"}</span><span aria-hidden>←</span><b className="font-semibold text-[var(--ink)]">{priceRange(after.min, after.max) || "بلا نطاق"}</b></div>}
    {after.field === "evidence" && b.field === "evidence" && b.level !== after.level && <div className="flex items-center gap-2"><EvidencePill level={b.level} /><span aria-hidden>←</span><EvidencePill level={after.level} /></div>}
    <p className="rounded-xl bg-[var(--surface)] px-3 py-2 text-[13px] leading-7 text-[var(--ink)]" dir="auto">{wordDiff(b.text, after.text).map((x, i) =>
      <span key={i} className={x.t === "add" ? "rounded bg-[color-mix(in_oklab,var(--accent)_22%,transparent)] px-0.5" : x.t === "del" ? "rounded bg-[color-mix(in_oklab,var(--danger)_14%,transparent)] px-0.5 text-[var(--danger)] line-through" : ""}>{x.s}{" "}</span>)}</p>
  </div>;
}
