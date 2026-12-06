"use client";
import { useEffect, useState } from "react";
import { ACTION_AR, STAGE_AR, type Stage } from "@/lib/doctor-stage-core";
import type { doctorStages } from "@/lib/doctor-stages";
import { TONE } from "@/components/ui";

export type DoctorStages = Awaited<ReturnType<typeof doctorStages>>;

/** One hue from faint to full along the funnel (mixed into the surface, so it reads in light and dark), refused in the danger colour. */
export const STAGE_COLOR: Record<Stage, string> = {
  none: "var(--bar)",
  presented: "color-mix(in oklab, var(--accent-strong) 32%, var(--surface))",
  interested: "color-mix(in oklab, var(--accent-strong) 55%, var(--surface))",
  trial: "color-mix(in oklab, var(--accent-strong) 78%, var(--surface))",
  ordering: "var(--accent-strong)",
  regular: "var(--accent-text)",
  refused: "var(--danger)",
};
const PILL: Record<Stage, string> = { none: TONE.mute, presented: TONE.mute, interested: TONE.mute, trial: TONE.mute, ordering: TONE.ok, regular: TONE.ok, refused: TONE.bad };

export function StagePill({ stage }: { stage: Stage }) {
  return <span className={`inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full px-2.5 py-0.5 text-[11.5px] font-medium ${PILL[stage]}`}>
    <i className="h-2 w-2 rounded-full" style={{ background: STAGE_COLOR[stage] }} />{STAGE_AR[stage]}
  </span>;
}

/** A row per product: name, the next step when there is one, and the stage. */
export function StageList({ data }: { data: DoctorStages }) {
  if (!data.products.length) return null;
  return <div>
    <ul className="divide-y divide-[var(--border)]">{data.products.map(p => <li key={p.product_id} className="flex items-center gap-2 py-2">
      <span className="min-w-0 flex-1 truncate text-[13px] font-medium text-[var(--ink)]" dir="auto">{p.name}</span>
      {p.action && <span className="shrink-0 text-[11.5px] font-medium text-[var(--accent-text)]">{ACTION_AR[p.action]}</span>}
      <StagePill stage={p.stage} />
    </li>)}</ul>
    {!data.linked && <div className="mt-1 text-[11px] text-[var(--muted)]">العيادة غير مربوطة بدفترة، فلا تظهر مشترياتها في المراحل.</div>}
  </div>;
}

/** The doctor panel: loads the stages of one doctor. */
export function DoctorStagesBlock({ doctorId }: { doctorId: string }) {
  const [d, setD] = useState<DoctorStages | null | undefined>(undefined);
  useEffect(() => {
    let on = true; setD(undefined);
    fetch(`/api/doctors/${doctorId}/stages`).then(r => r.ok ? r.json() : null).then(j => { if (on) setD(j); }).catch(() => { if (on) setD(null); });
    return () => { on = false; };
  }, [doctorId]);
  if (d === undefined) return <div className="es-shimmer h-24 rounded-2xl" />;
  if (!d?.products.length) return null;
  return <div><div className="es-card-title !text-sm mb-1">المراحل مع المنتجات</div><StageList data={d} /></div>;
}
