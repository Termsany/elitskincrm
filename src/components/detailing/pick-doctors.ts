"use client";
import { useEffect, useState } from "react";
import { queuedCheckins } from "@/lib/checkin-sync";

/** A doctor offered at the end of a presentation. `tag`: waiting = checked in, visit not completed · next = next in today's plan. */
export type PickDoctor = { id: string; name: string; sub: string; tag?: "waiting" | "next" | "plan" };

type PlanRow = { doctor_id: string; doctor_name: string; clinic_name: string | null; city: string | null; done: boolean };
type ServerCheckin = { doctor_id: string; doctor_name: string; checked_in_at: string };

const hm = (iso: string) => new Intl.DateTimeFormat("ar-SA-u-nu-latn", { hour: "2-digit", minute: "2-digit", hour12: false, timeZone: "Asia/Riyadh" }).format(new Date(iso));

/**
 * The rep's doctors for «مع أي طبيب كانت الزيارة؟», in the order the home page works through them:
 * open check-ins first (oldest first), then today's plan doctors not yet visited (the first one is «التالي»).
 * Read from the same APIs as «يومي», so it also works from the copy saved for offline use.
 */
export function usePickDoctors(enabled: boolean): PickDoctor[] {
  const [list, setList] = useState<PickDoctor[]>([]);
  useEffect(() => {
    if (!enabled) return;
    let alive = true;
    const get = <T,>(u: string) => fetch(u, { cache: "no-store" }).then(r => r.ok ? r.json() as Promise<T> : null).catch(() => null);
    void Promise.all([get<{ plan: PlanRow[] }>("/api/my/home"), get<{ checkins: ServerCheckin[] }>("/api/visits/checkins")]).then(([home, ck]) => {
      if (!alive) return;
      const plan = home?.plan || [];
      const waiting = [
        ...(ck?.checkins || []).map(c => ({ id: c.doctor_id, name: c.doctor_name, at: c.checked_in_at })),
        ...queuedCheckins().map(x => ({ id: String(x.payload.doctorId), name: x.doctor || "طبيب", at: x.at })),
      ].filter((w, i, a) => a.findIndex(x => x.id === w.id) === i && !plan.some(p => p.doctor_id === w.id && p.done))
        .sort((a, b) => a.at.localeCompare(b.at));
      const out: PickDoctor[] = waiting.map(w => ({ id: w.id, name: w.name, sub: `حضور ${hm(w.at)} · بانتظار الإكمال`, tag: "waiting" }));
      let first = !out.length;
      for (const p of plan) {
        if (p.done || out.some(x => x.id === p.doctor_id)) continue;
        out.push({ id: p.doctor_id, name: p.doctor_name, sub: [first ? "التالي في خطتك" : null, p.clinic_name, p.city].filter(Boolean).join(" · "), tag: first ? "next" : "plan" });
        first = false;
      }
      setList(out);
    });
    return () => { alive = false; };
  }, [enabled]);
  return list;
}
