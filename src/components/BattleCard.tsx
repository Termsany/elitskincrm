import Link from "next/link";
import { L, num } from "@/lib/fmt";
import { EVIDENCE, EVIDENCE_TONE, UNVERIFIED, VERIFIED, type Avoid, type Claim, type EvidenceLevel, type KnownUser, type Source } from "@/lib/competitor-profiles-core";
import { Icon } from "@/components/Icon";
import { Pill } from "@/components/ui";

/** The read-only competitor battle card (the rep's page and «الملفات»), and our product's profile. */

export type CardProfile = {
  what_it_is: string; mechanism: string; evidence_level: EvidenceLevel; evidence: string; sessions: string; price_text: string; price_min: number | null; price_max: number | null;
  presence: string; regulatory: string; strengths: Claim[]; weaknesses: Claim[]; avoid: Avoid[]; sources: Source[]; updated_at: string; updated_by: "owner" | "research";
};
export type CardPoint = { product_id: string; product: string; text: string; verified: boolean; urls: string[] };
export type CardKnown = KnownUser & { clinic: { id: string; name: string; doctor_id: string | null } | null };
export type OurProfile = { what_it_is: string; evidence_level: EvidenceLevel; evidence: string; allowed: Claim[]; avoid: Avoid[]; gaps: string[]; sources: Source[]; updated_at: string };

const host = (u: string) => { try { return new URL(u).hostname.replace(/^www\./, ""); } catch { return u; } };
export const longDay = (at: string) => new Date(at).toLocaleDateString(L, { day: "numeric", month: "short", year: "numeric", timeZone: "Asia/Riyadh" });
export const updated = (at: string, by?: "owner" | "research") => `حُدّث ${longDay(at)}${by ? ` · ${by === "research" ? "من البحث الشهري" : "من المالك"}` : ""}`;
export const priceRange = (min: number | null, max: number | null) =>
  min === null && max === null ? "" : min !== null && max !== null && min !== max ? `${num(min)}–${num(max)} ر.س` : `${num((min ?? max)!)} ر.س`;

export function EvidencePill({ level }: { level: EvidenceLevel }) {
  return <Pill tone={EVIDENCE_TONE[level]}>الأدلة: {EVIDENCE[level]}</Pill>;
}

export function SourceLinks({ urls }: { urls: string[] }) {
  return <>{urls.map(u => <a key={u} href={u} target="_blank" rel="noopener noreferrer" className="es-link inline-flex max-w-[14rem] items-center truncate text-[11px] text-[var(--accent-text)] underline-offset-2 hover:underline" dir="ltr">{host(u)}</a>)}</>;
}

/** One statement with its status: «موثّق بمصدر» with the source links, or «غير مؤكد». */
export function ClaimLine({ c }: { c: Pick<Claim, "text" | "verified" | "urls"> }) {
  return <li className="py-1.5">
    <p className="text-[13px] leading-6 text-[var(--ink)]" dir="auto">{c.text}</p>
    <div className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5">
      <Pill tone={c.verified ? "ok" : "warn"} className="!px-2 !py-0 !text-[10.5px]">{c.verified ? VERIFIED : UNVERIFIED}</Pill>
      <SourceLinks urls={c.urls} />
    </div>
  </li>;
}

function Block({ title, children, className = "" }: { title: string; children: React.ReactNode; className?: string }) {
  return <section className={className}><h4 className="mb-1 text-[12px] font-semibold text-[var(--muted)]">{title}</h4>{children}</section>;
}

export function AvoidList({ items }: { items: Avoid[] }) {
  return <ul className="space-y-1.5">{items.map((a, i) => <li key={i} className="flex gap-2 rounded-xl bg-[color-mix(in_oklab,var(--danger)_7%,transparent)] px-3 py-2">
    <Icon name="x" size={14} className="mt-1 shrink-0 text-[var(--danger)]" />
    <div className="min-w-0"><div className="text-[13px] font-medium text-[var(--ink)]" dir="auto">{a.text}</div>{a.why && <div className="text-[11.5px] text-[var(--muted)]" dir="auto">{a.why}</div>}</div>
  </li>)}</ul>;
}

export function Sources({ items }: { items: Source[] }) {
  if (!items.length) return null;
  return <details className="group rounded-xl bg-[var(--surface-2)] px-3 py-2">
    <summary className="flex cursor-pointer list-none items-center justify-between text-[12px] font-medium text-[var(--muted)]">المصادر ({items.length})<Icon name="chevron" size={14} className="transition group-open:rotate-180" /></summary>
    <ol className="mt-1.5 list-decimal space-y-1 ps-5 text-[12px]">{items.map(s => <li key={s.url}><a href={s.url} target="_blank" rel="noopener noreferrer" className="text-[var(--ink)] underline-offset-2 hover:underline" dir="auto">{s.title}</a> <span className="text-[10.5px] text-[var(--muted)]" dir="ltr">{host(s.url)}</span></li>)}</ol>
  </details>;
}

/** The clinics known (public sources) to use it; a clinic matched in the app opens its doctor. */
export function KnownClinics({ items }: { items: CardKnown[] }) {
  if (!items.length) return <p className="text-[12px] text-[var(--muted)]">لا عيادات معروفة من المصادر العامة</p>;
  return <ul className="space-y-1">{items.map(k => <li key={`${k.name_ar}|${k.city_ar}`} className="rounded-xl bg-[var(--surface-2)] px-3 py-2">
    <div className="flex flex-wrap items-baseline justify-between gap-x-2">
      <span className="text-[13px] font-medium text-[var(--ink)]" dir="auto">{k.name_ar}{k.city_ar && <span className="font-normal text-[var(--muted)]"> · {k.city_ar}</span>}</span>
      <SourceLinks urls={[k.url]} />
    </div>
    {k.note && <div className="text-[11.5px] text-[var(--muted)]" dir="auto">{k.note}</div>}
    {k.clinic && (k.clinic.doctor_id
      ? <Link href={`/doctors/${k.clinic.doctor_id}`} className="mt-1 inline-flex items-center gap-1 text-[11.5px] font-medium text-[var(--accent-text)]"><Icon name="clinic" size={13} />في التطبيق: {k.clinic.name}</Link>
      : <span className="mt-1 inline-flex items-center gap-1 text-[11.5px] text-[var(--muted)]"><Icon name="clinic" size={13} />في التطبيق: {k.clinic.name}</span>)}
  </li>)}</ul>;
}

/** «كيف نرد»: the talking points grouped by our product. */
export function TalkingPoints({ points }: { points: CardPoint[] }) {
  const groups = [...new Set(points.map(p => p.product_id))].map(id => ({ id, name: points.find(p => p.product_id === id)!.product, items: points.filter(p => p.product_id === id) }));
  if (!groups.length) return <p className="text-[12px] text-[var(--muted)]">لا نقاط رد مسجّلة لمنتجاتنا</p>;
  return <div className="space-y-2">{groups.map(g => <div key={g.id} className="rounded-2xl bg-[var(--surface-2)] px-3 py-2">
    <div className="text-[12px] font-semibold text-[var(--accent-text)]" dir="auto">{g.name}</div>
    <ul className="divide-y divide-[var(--border)]">{g.items.map((p, i) => <ClaimLine key={i} c={p} />)}</ul>
  </div>)}</div>;
}

const FACTS: Array<[keyof CardProfile, string]> = [["what_it_is", "ما هو"], ["mechanism", "آلية العمل"], ["evidence", "قوة الأدلة"], ["sessions", "عدد الجلسات"], ["price_text", "نطاق السعر"], ["presence", "الوجود في السعودية والشرقية"], ["regulatory", "الوضع التنظيمي"]];

/**
 * The card body: how to respond first (talking points, what not to say, their strengths and weaknesses), then the facts and
 * the clinics known to use it (`known` null where «فرص» already lists them). `inList`: the name is already shown above.
 */
export function BattleCard({ name, company, p, points, known, live, inList = false }: { name: string; company: string; p: CardProfile; points: CardPoint[]; known: CardKnown[] | null; live?: React.ReactNode; inList?: boolean }) {
  return <article className="space-y-4">
    <header className="flex flex-wrap items-start justify-between gap-2">
      {inList ? <span /> : <div className="min-w-0"><h3 className="text-[17px] font-semibold text-[var(--ink)]" dir="auto">{name}</h3><div className="text-[12px] text-[var(--muted)]" dir="auto">{company}</div></div>}
      <div className="flex flex-col items-end gap-1"><EvidencePill level={p.evidence_level} /><span className="text-[11px] text-[var(--muted)]">{updated(p.updated_at, p.updated_by)}</span></div>
    </header>
    {live}
    <div className="grid gap-4 lg:grid-cols-5">
      <div className="space-y-4 lg:col-span-3">
        <Block title="كيف نرد"><TalkingPoints points={points} /></Block>
        {p.avoid.length > 0 && <Block title="عبارات لا تُستخدم"><AvoidList items={p.avoid} /></Block>}
        <div className="grid gap-4 sm:grid-cols-2">
          <Block title="نقاط القوة">{p.strengths.length ? <ul className="divide-y divide-[var(--border)]">{p.strengths.map((c, i) => <ClaimLine key={i} c={c} />)}</ul> : <p className="text-[12px] text-[var(--muted)]">—</p>}</Block>
          <Block title="نقاط الضعف">{p.weaknesses.length ? <ul className="divide-y divide-[var(--border)]">{p.weaknesses.map((c, i) => <ClaimLine key={i} c={c} />)}</ul> : <p className="text-[12px] text-[var(--muted)]">—</p>}</Block>
        </div>
      </div>
      <div className="space-y-4 lg:col-span-2">
        <dl className="space-y-2.5">{FACTS.filter(([k]) => p[k]).map(([k, label]) => <div key={k}>
          <dt className="text-[12px] font-semibold text-[var(--muted)]">{label}{k === "price_text" && priceRange(p.price_min, p.price_max) && <span className="ms-2 rounded-full bg-[var(--surface-2)] px-2 py-0.5 text-[11px] font-medium tabular-nums text-[var(--ink)]">{priceRange(p.price_min, p.price_max)}</span>}</dt>
          <dd className="text-[13px] leading-6 text-[var(--ink)]" dir="auto">{String(p[k])}</dd>
        </div>)}</dl>
        {known && <Block title="عيادات معروفة تستخدمه"><KnownClinics items={known} /></Block>}
        <Sources items={p.sources} />
      </div>
    </div>
  </article>;
}

/** Our product's profile: what it is, the evidence, what may be said and what may not, and the known gaps. */
export function OurProfileCard({ name, p }: { name: string; p: OurProfile }) {
  return <article className="space-y-3">
    <header className="flex flex-wrap items-start justify-between gap-2">
      <h3 className="text-[16px] font-semibold text-[var(--ink)]" dir="auto">{name}</h3>
      <div className="flex flex-col items-end gap-1"><EvidencePill level={p.evidence_level} /><span className="text-[11px] text-[var(--muted)]">{updated(p.updated_at)}</span></div>
    </header>
    {p.what_it_is && <p className="text-[13px] leading-6 text-[var(--ink)]" dir="auto">{p.what_it_is}</p>}
    {p.evidence && <Block title="الأدلة"><p className="text-[13px] leading-6 text-[var(--ink)]" dir="auto">{p.evidence}</p></Block>}
    <div className="grid gap-4 sm:grid-cols-2">
      <Block title="ما يُقال">{p.allowed.length ? <ul className="divide-y divide-[var(--border)]">{p.allowed.map((c, i) => <ClaimLine key={i} c={c} />)}</ul> : <p className="text-[12px] text-[var(--muted)]">—</p>}</Block>
      <Block title="ما لا يُقال">{p.avoid.length ? <AvoidList items={p.avoid} /> : <p className="text-[12px] text-[var(--muted)]">—</p>}</Block>
    </div>
    {p.gaps.length > 0 && <Block title="فجوات معروفة"><ul className="list-disc space-y-1 ps-5 text-[12.5px] text-[var(--ink)]">{p.gaps.map((g, i) => <li key={i} dir="auto">{g}</li>)}</ul></Block>}
    <Sources items={p.sources} />
  </article>;
}
