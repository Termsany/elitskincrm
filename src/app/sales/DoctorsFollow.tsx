"use client";
import { useEffect, useState } from "react";
import Link from "next/link";
import { api } from "@/lib/api";
import { ClassMark, Note, TONE } from "@/components/ui";
import { Icon } from "@/components/Icon";
import type { FollowDoctor, FollowItem } from "@/lib/doctor-stages";

type Data = { today: string; window: number; doctors: FollowDoctor[] };
const CAP = 6;

/** "بقي 9 أيام" with the Arabic number agreement. */
const daysLeft = (n: number) => n === 0 ? "آخر يوم" : n === 1 ? "بقي يوم" : n === 2 ? "بقي يومان" : n <= 10 ? `بقي ${n} أيام` : `بقي ${n} يومًا`;

/**
 * «المتابعة» with doctors: samples still waiting for an order (soonest deadline first), then the doctors ready for the next step.
 * One row per doctor: a doctor with both shows once, under the samples, with all his products.
 */
export default function DoctorsFollow({ repQ }: { repQ: string }) {
  const [d, setD] = useState<Data | null>(null);
  const [err, setErr] = useState("");
  useEffect(() => { void api<Data>(`/api/sales?view=doctors${repQ}`).then(r => r.ok ? (setD(r.data), setErr("")) : setErr(r.error)); }, [repQ]);
  if (err) return <Note tone="bad">{err}</Note>;
  if (!d) return <div className="es-shimmer h-32 rounded-[24px]" />;
  const pending = d.doctors.filter(x => x.days_left !== null), ready = d.doctors.filter(x => x.days_left === null);
  if (!d.doctors.length) return null;
  return <section className="es-card !p-4 space-y-4">
    {pending.length > 0 && <Group title="عينات في انتظار طلب" sub={`مهلة ${d.window} يومًا من أول عينة`} rows={pending} />}
    {ready.length > 0 && <Group title="جاهزون للخطوة التالية" rows={ready} />}
  </section>;
}

function Group({ title, sub, rows }: { title: string; sub?: string; rows: FollowDoctor[] }) {
  const [all, setAll] = useState(false);
  return <div>
    <div className="mb-1.5 flex items-baseline gap-2"><h3 className="text-[14px] font-semibold text-[var(--ink)]">{title}</h3><span className="text-[12px] tabular-nums text-[var(--muted)]">{rows.length}</span>{sub && <span className="ms-auto text-[11px] text-[var(--muted)]">{sub}</span>}</div>
    <ul className="divide-y divide-[var(--border)]">{(all ? rows : rows.slice(0, CAP)).map(r => <li key={r.id}>
      <Link href={`/doctors/${r.id}`} className="flex items-start gap-3 rounded-xl px-1 py-2.5 transition hover:bg-[var(--surface-2)]">
        <ClassMark cls={r.cls} size="sm" />
        <div className="min-w-0 flex-1 sm:flex sm:items-center sm:gap-4">
          <div className="min-w-0 sm:w-64 sm:shrink-0">
            <div className="truncate text-[13.5px] font-medium text-[var(--ink)]" dir="auto">{r.name}</div>
            <div className="truncate text-[11.5px] text-[var(--muted)]" dir="auto">{[r.clinic, r.city].filter(Boolean).join(" · ") || "—"}</div>
          </div>
          <div className="mt-1.5 flex flex-wrap gap-1.5 sm:mt-0 sm:flex-1">{r.items.map(i => <Item key={i.product} i={i} />)}</div>
        </div>
        <Icon name="chevron-left" size={16} className="mt-1 shrink-0 text-[var(--muted)]" />
      </Link>
    </li>)}</ul>
    {rows.length > CAP && <button type="button" onClick={() => setAll(!all)} className="mt-1 w-full rounded-xl py-2 text-[12px] font-medium text-[var(--accent-text)] hover:bg-[var(--surface-2)]">{all ? "عرض أقل" : `عرض الكل (${rows.length})`}</button>}
  </div>;
}

function Item({ i }: { i: FollowItem }) {
  const pending = i.action === "pending";
  const tone = pending ? (i.days_left! <= 7 ? TONE.warn : TONE.mute) : TONE.ok;
  return <span className={`inline-flex max-w-full items-center gap-1 rounded-full px-2.5 py-0.5 text-[11.5px] font-medium ${tone}`}>
    <b className="truncate font-semibold" dir="auto">{i.product}</b>
    <span className="whitespace-nowrap">· {pending ? `${i.units} وحدة · ${daysLeft(i.days_left!)}` : i.label}</span>
  </span>;
}
