"use client";
import Link from "next/link";
import { useEffect, useState } from "react";
import { Icon } from "@/components/Icon";
import { api } from "@/lib/api";
import type { RepCoaching } from "@/lib/coaching";
import { Pill, TONE } from "@/components/ui";

/** Rep home: «تطويري» in one line (a report waiting for «اطّلعت», open agreed actions); hidden until he has a shared ride. */
export default function CoachingHomeCard() {
  const [d, setD] = useState<RepCoaching | null>(null);
  useEffect(() => { void api<RepCoaching>("/api/coaching").then(r => r.ok && setD(r.data)); }, []);
  if (!d?.rides.length) return null;
  const unread = d.rides.find(r => !r.acknowledged_at), open = d.actions.filter(a => a.status === "pending" || a.status === "in_progress").length;
  return <Link href={unread ? `/coaching/${unread.id}` : "/coaching"} className="es-card-in flex items-center gap-3 rounded-[24px] bg-[var(--surface)] p-4 transition hover:bg-[var(--surface-2)]" aria-label="تطويري">
    <span className={`grid h-11 w-11 shrink-0 place-items-center rounded-2xl ${TONE.ok}`}><Icon name="trophy" size={20} /></span>
    <div className="min-w-0 flex-1">
      <b className="block text-[14px] font-semibold text-[var(--ink)]">تطويري</b>
      <div className="mt-1 flex flex-wrap items-center gap-1.5 text-[11.5px] text-[var(--muted)]">
        <span>{d.rides.length} {d.rides.length > 2 ? "تقارير" : "تقرير"} مرافقة · {open} إجراء مفتوح</span>
        {unread && <Pill tone="warn">تقرير جديد بانتظار اطّلاعك</Pill>}
      </div>
    </div>
    <Icon name="chevron-left" size={16} />
  </Link>;
}
