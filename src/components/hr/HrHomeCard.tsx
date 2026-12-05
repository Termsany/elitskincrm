"use client";
import Link from "next/link";
import { useEffect, useState } from "react";
import { Icon } from "@/components/Icon";
import type { Balance, HrRow, PayLine } from "@/lib/hr";
import { Pill } from "@/components/office/kit";
import { BalanceRing, KINDS, StatusPill, dshort, kindOf, kindTint, mlabel, sar } from "./hr-ui";

type Data = { today: string; month: string; requests: HrRow[]; balance: Balance | null; payroll: PayLine | null };

/** Rep home: leave balance, latest request decision and one-tap entry to new requests. */
export default function HrHomeCard() {
  const [d, setD] = useState<Data | null>(null);
  useEffect(() => { void fetch("/api/hr-requests", { cache: "no-store" }).then(r => r.ok ? r.json() : null).then(j => j && setD(j)).catch(() => null); }, []);
  if (!d) return null;
  const b = d.balance, last = d.requests[0], pay = d.payroll;
  const up = d.requests.filter(r => r.kind === "leave" && ["approved", "completed"].includes(r.status) && (r.end_date || "") >= d.today).sort((a, b) => (a.start_date || "").localeCompare(b.start_date || ""))[0];
  return <section className="es-card-in flex flex-wrap items-center gap-4 rounded-[24px] bg-[var(--surface)] p-4 sm:p-5" aria-label="طلباتي الإدارية">
    {b && <BalanceRing remaining={b.remaining} total={b.entitled + b.carryover} size={72} />}
    <div className="min-w-0 flex-1">
      <b className="font-semibold text-[var(--ink)]">رصيد إجازتك {b?.remaining ?? 0} يوم</b>
      <div className="mt-1 flex flex-wrap items-center gap-1.5 text-[11.5px] text-[var(--muted)]">
        {up && <Pill tone="ok"><Icon name="calendar" size={12} />{up.start_date! <= d.today ? `في إجازة حتى ${dshort(up.end_date)}` : `إجازتك تبدأ ${dshort(up.start_date)}`}</Pill>}
        {last && <Link href={`/work?hr=${last.id}#hr`} className="inline-flex items-center gap-1.5 hover:underline">آخر طلب: {kindOf(last.kind).label} <StatusPill s={last.status} /></Link>}
        {pay && (pay.unpaid > 0 || pay.advance > 0) && <Pill tone="bad">خصم {mlabel(d.month)} {sar(pay.unpaid + pay.advance, 2)}</Pill>}
      </div>
    </div>
    <div className="flex w-full gap-1.5">{KINDS.map(k => <Link key={k.id} href="/work#hr" title={k.label} className="group flex flex-1 flex-col items-center gap-1 rounded-2xl p-2 text-center transition hover:bg-[var(--surface-2)]">
      <span className="flex h-10 w-10 items-center justify-center rounded-2xl transition-transform duration-300 group-hover:-translate-y-0.5 group-hover:scale-110" style={kindTint(k)}><Icon name={k.icon} size={19} /></span>
      <span className="text-[11px] font-medium text-[var(--ink)]">{k.label}</span></Link>)}</div>
  </section>;
}
