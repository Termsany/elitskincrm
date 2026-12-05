"use client";
import Link from "next/link";
import { useEffect, useState } from "react";
import { Icon } from "@/components/Icon";
import { api } from "@/lib/api";
import type { CustodyView } from "@/lib/custody";
import { sarExact as sar } from "@/lib/fmt";
import { Pill, TONE } from "@/components/ui";

/** Rep home: his custody in one line (cash available, assets held, samples over-used); hidden when he holds none. */
export default function CustodyHomeCard() {
  const [d, setD] = useState<CustodyView | null>(null);
  useEffect(() => { void api<CustodyView>("/api/custody").then(r => r.ok && setD(r.data)); }, []);
  if (!d?.has) return null;
  const negative = d.products.filter(p => p.balance < 0).length, unconfirmed = d.cashHistory.some(e => e.type === "issue" && !e.acknowledged_at) || d.productMoves.some(m => m.direction === "issue" && !m.acknowledged_at) || d.assets.some(a => !a.returned_on && !a.acknowledged_at);
  return <Link href="/custody" className="es-card-in flex items-center gap-3 rounded-[24px] bg-[var(--surface)] p-4 transition hover:bg-[var(--surface-2)]" aria-label="عهدتي">
    <span className={`grid h-11 w-11 shrink-0 place-items-center rounded-2xl ${TONE.ok}`}><Icon name="receipt" size={20} /></span>
    <div className="min-w-0 flex-1">
      <b className="block text-[14px] font-semibold text-[var(--ink)]">عهدتي</b>
      <div className="mt-1 flex flex-wrap items-center gap-1.5 text-[11.5px] text-[var(--muted)]">
        <span>المتاح <b className="tabular-nums text-[var(--ink)]">{sar(d.cash.available)}</b></span>
        <span>· {d.openAssets} أصل</span>
        {negative > 0 && <Pill tone="bad">عينات بالسالب</Pill>}
        {unconfirmed && <Pill tone="warn">بانتظار تأكيدك</Pill>}
      </div>
    </div>
    <Icon name="chevron-left" size={16} />
  </Link>;
}
