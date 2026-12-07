"use client";
import { useEffect, useState } from "react";
import Link from "next/link";
import { api } from "@/lib/api";
import { L } from "@/lib/fmt";
import { EVIDENCE } from "@/lib/competitor-profiles-core";
import type { BattleCards as Data } from "@/lib/competitor-profiles";
import { BattleCard, OurProfileCard } from "@/components/BattleCard";
import { Icon } from "@/components/Icon";
import { Empty, Note, Shimmer } from "@/components/ui";

const day = (d: string) => new Date(`${d}T12:00:00Z`).toLocaleDateString(L, { day: "numeric", month: "short", timeZone: "UTC" });

/** The rep's battle cards: one open at a time (the one linked from a doctor first), then his products' profiles. */
export default function BattleCards({ open: first }: { open?: string }) {
  const [d, setD] = useState<Data | null>(null); const [err, setErr] = useState("");
  const [open, setOpen] = useState<string | null>(first || null);
  useEffect(() => { void api<Data>("/api/competitors/battle").then(r => { if (r.ok) setD(r.data); else setErr(r.error); }); }, []);
  useEffect(() => { if (d && first) document.getElementById(`card-${first}`)?.scrollIntoView({ block: "start" }); }, [d, first]);
  if (err) return <Note tone="bad">{err}</Note>;
  if (!d) return <Shimmer n={3} h="h-20" />;
  if (!d.cards.length && !d.ours.length) return <section className="es-card"><Empty icon="flag" title="لا ملفات منافسين لمنتجاتك بعد" /></section>;
  return <div className="space-y-3">
    {d.cards.map(c => { const on = open === c.id; return <section key={c.id} id={`card-${c.id}`} className="es-card scroll-mt-24 !p-0">
      <button type="button" onClick={() => setOpen(on ? null : c.id)} aria-expanded={on} className="flex w-full items-center gap-3 p-4 text-right">
        <div className="min-w-0 flex-1">
          <div className="truncate text-[15px] font-semibold text-[var(--ink)]" dir="auto">{c.name} <span className="text-[12px] font-normal text-[var(--muted)]">· {c.company}</span></div>
          <div className="truncate text-[11.5px] text-[var(--muted)]" dir="auto">الأدلة: {EVIDENCE[c.evidence_level]} · {c.points.length} نقطة رد{c.mine.length ? ` · ${c.mine.length} من أطبائك يستخدمونه` : ""}</div>
        </div>
        <Icon name="chevron" size={16} className={`shrink-0 text-[var(--muted)] transition ${on ? "rotate-180" : ""}`} />
      </button>
      {on && <div className="es-fade border-t border-[var(--border)] p-4">
        <BattleCard inList name={c.name} company={c.company} p={c} points={c.points} known={c.known} live={c.mine.length > 0 && <div className="rounded-2xl bg-[var(--surface-2)] p-3">
          <div className="mb-1 text-[12px] font-semibold text-[var(--muted)]">أطباؤك الذين يستخدمونه حسب آخر زيارة</div>
          <ul className="space-y-1">{c.mine.map(m => <li key={m.doctor_id}><Link href={`/doctors/${m.doctor_id}`} className="flex items-center justify-between gap-2 rounded-xl bg-[var(--surface)] px-3 py-2 text-[12.5px] hover:bg-[var(--surface-3)]">
            <span className="min-w-0 truncate" dir="auto"><b className="font-medium text-[var(--ink)]">{m.doctor}</b>{m.clinic_name && <span className="text-[var(--muted)]"> · {m.clinic_name}</span>}</span>
            <span className="shrink-0 tabular-nums text-[11px] text-[var(--muted)]">{day(m.day)}</span>
          </Link></li>)}</ul>
        </div>} />
      </div>}
    </section>; })}
    {d.ours.length > 0 && <section className="es-card !p-4">
      <h2 className="es-card-title mb-3">منتجاتك</h2>
      <div className="divide-y divide-[var(--border)]">{d.ours.map(o => <div key={o.product_id} className="py-4 first:pt-0 last:pb-0"><OurProfileCard name={o.name} p={o} /></div>)}</div>
    </section>}
  </div>;
}
