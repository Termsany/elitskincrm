"use client";
import { useEffect, useState } from "react";
import Link from "next/link";
import { L, sar } from "@/lib/fmt";
import { USAGE, USAGE_TONE } from "@/lib/competitors-core";
import type { DoctorCompetitor } from "@/lib/competitors";
import { Pill, SOFT_SM } from "@/components/ui";

const day = (d: string) => new Intl.DateTimeFormat(L, { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" }).format(new Date(`${d}T12:00:00Z`));

/** The competitor products the doctor (or a colleague in his clinic) uses or tried: the latest report of each, with its battle card when there is one. */
export function CompetitorList({ items }: { items: DoctorCompetitor[] }) {
  if (!items.length) return null;
  return <ul className="divide-y divide-[var(--border)]">{items.map((c, i) => <li key={i} className="flex items-center gap-2 py-2">
    <div className="min-w-0 flex-1">
      <div className="truncate text-[13px] font-medium text-[var(--ink)]" dir="auto">{c.name}{c.company && <span className="font-normal text-[var(--muted)]"> · {c.company}</span>}</div>
      <div className="truncate text-[11px] tabular-nums text-[var(--muted)]" dir="auto">{[`آخر تقرير ${day(c.day)}`, c.price !== null ? sar(c.price) : "", c.doctor ? `عند ${c.doctor}` : ""].filter(Boolean).join(" · ")}</div>
    </div>
    <Pill tone={USAGE_TONE[c.usage]}>{USAGE[c.usage]}</Pill>
    {c.card && <Link href={`/competitors?id=${c.card}`} className={`${SOFT_SM} !h-8 !px-2.5 !text-[12px]`}>كيف ترد</Link>}
  </li>)}</ul>;
}

/** The doctor panel: loads the competitor products of one doctor and his clinic. */
export function DoctorCompetitorsBlock({ doctorId }: { doctorId: string }) {
  const [items, setItems] = useState<DoctorCompetitor[] | null>(null);
  useEffect(() => {
    let on = true; setItems(null);
    fetch(`/api/doctors/${doctorId}/competitors`).then(r => r.ok ? r.json() : null).then(j => { if (on) setItems(j?.items || []); }).catch(() => { if (on) setItems([]); });
    return () => { on = false; };
  }, [doctorId]);
  if (!items?.length) return null;
  return <div><div className="es-card-title mb-1 !text-sm">المنافسون</div><CompetitorList items={items} /></div>;
}
