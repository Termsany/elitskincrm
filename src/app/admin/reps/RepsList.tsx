"use client";
import { useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useToast } from "@/components/Toast";
import type { RepRow } from "@/lib/rep-board";
import { fdate, pct, rateTone } from "@/app/plans/PlanParts";
import { TONE, FIELD, Stat } from "@/components/ui";
import { DeviceTag, scoreTone, StatusDot, Trend } from "./RepParts";
import type { SetupStatus } from "@/lib/device-status";

/** Needs a look: a low score, a plan or change waiting for a decision, or behind on A doctors. */
const attention = (r: RepRow) => r.active && ((r.score !== null && r.score < 60) || r.pending > 0 || (!!r.a && r.a.done < r.a.need));

/** «المناديب»: every rep's today, week, month score and target on one list, with his phone setup; the owner also adds reps here. */
export default function RepsList({ rows: all, canAdd, devices }: { rows: RepRow[]; canAdd: boolean; devices: Record<string, SetupStatus> }) {
  const [q, setQ] = useState(""); const [filter, setFilter] = useState<"active" | "attention" | "stopped">("active");
  const [adding, setAdding] = useState(false);
  // an account whose sales went to eliteSkin is out of the lists and counts; it stays reachable in the line under them
  const rows = useMemo(() => all.filter(r => !r.moved), [all]), gone = all.filter(r => r.moved);
  const active = rows.filter(r => r.active);
  const shown = useMemo(() => rows.filter(r => (filter === "stopped" ? !r.active : filter === "attention" ? attention(r) : r.active)
    && (!q.trim() || `${r.name} ${r.email} ${r.product || ""}`.toLowerCase().includes(q.trim().toLowerCase()))), [rows, q, filter]);
  const sum = (f: (r: RepRow) => number) => active.reduce((a, r) => a + f(r), 0);
  const todayP = sum(r => r.today.planned), todayD = sum(r => r.today.done), weekP = sum(r => r.week.planned), weekD = sum(r => r.week.done);
  const scored = active.filter(r => r.score !== null), avg = scored.length ? Math.round(scored.reduce((a, r) => a + r.score!, 0) / scored.length) : null;
  const todayPct = pct(todayD, todayP), weekPct = pct(weekD, weekP);

  return <div className="space-y-4">
    <section className="es-card es-card-in">
      <div className="flex flex-wrap items-center gap-2">
        <h1 className="es-card-title flex-1">المناديب</h1>
        {canAdd && <button type="button" onClick={() => setAdding(x => !x)} className="es-btn-accent">{adding ? "إلغاء" : "إضافة مندوب"}</button>}
      </div>
      {adding && canAdd && <AddRep />}
      <div className="mt-4 grid grid-cols-2 gap-4 sm:grid-cols-4">
        <Stat label="في الميدان اليوم" value={active.filter(r => r.status === "active").length} unit={`من ${active.length}`} sub={`${sum(r => r.doneToday)} زيارة منفذة`} />
        <Stat label="خطة اليوم" value={todayPct ?? "—"} unit={todayPct === null ? undefined : "%"} sub={todayP ? `${todayD} من ${todayP} زيارة` : "لا زيارات مخططة"} />
        <Stat label="خطة الأسبوع" value={weekPct ?? "—"} unit={weekPct === null ? undefined : "%"} sub={weekP ? `${weekD} من ${weekP} زيارة` : "لا زيارات مخططة"} />
        <Stat label="متوسط التقييم" value={avg ?? "—"} unit={avg === null ? undefined : "من 100"} sub={`${active.filter(attention).length} بحاجة إلى متابعة`} />
      </div>
    </section>

    <section className="es-card es-card-in !px-2 !py-2 sm:!px-3" style={{ animationDelay: "60ms" }}>
      <div className="flex flex-col gap-2 p-1.5 sm:flex-row sm:items-center">
        <input type="search" value={q} onChange={e => setQ(e.target.value)} placeholder="بحث بالاسم أو البريد أو المنتج" aria-label="بحث في المناديب" className={`${FIELD} sm:max-w-xs`} />
        <div className="es-tabs">{([["active", `النشطون ${active.length}`], ["attention", `بحاجة إلى متابعة ${active.filter(attention).length}`], ["stopped", `الموقوفون ${rows.length - active.length}`]] as const).map(([k, l]) =>
          <button key={k} type="button" aria-pressed={filter === k} onClick={() => setFilter(k)} className="es-tabpill">{l}</button>)}</div>
      </div>
      <ul className="divide-y divide-[var(--border)]">{shown.map(r => <li key={r.id}>
        <Link href={`/admin/reps/${r.id}`} className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 gap-y-2 rounded-2xl px-2.5 py-3 transition hover:bg-[var(--surface-2)] md:grid-cols-[minmax(0,1fr)_repeat(3,5.75rem)_3.25rem_2.75rem] md:gap-x-2.5">
          <div className="min-w-0">
            <div className="flex items-center gap-2"><b className="truncate text-sm font-medium text-[var(--ink)]" dir="auto">{r.name}</b>
              {r.pending > 0 && <span className={`shrink-0 rounded-full px-2 py-0.5 text-[10.5px] font-medium ${TONE.warn}`}>بانتظار قرارك</span>}</div>
            <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1"><StatusDot status={r.status} />
              <span className="truncate text-[11.5px] text-[var(--muted)]" dir="auto">{[r.product, r.last_visit ? `آخر زيارة ${fdate(r.last_visit, { day: "numeric", month: "short" })}` : "لم يزر بعد"].filter(Boolean).join(" · ")}</span>
              {r.active && <DeviceTag s={devices[r.id]} />}</div>
          </div>
          <span className={`grid h-11 w-11 place-items-center rounded-2xl text-[15px] font-semibold tabular-nums md:order-6 ${scoreTone(r.score)}`} title="تقييم الشهر">{r.score ?? "—"}</span>
          <div className="col-span-2 grid grid-cols-3 gap-2 text-center md:contents">
            <Cell label="اليوم" p={r.today.pct} sub={r.today.planned ? `${r.today.done}/${r.today.planned}` : ""} />
            <Cell label="الأسبوع" p={r.week.pct} sub={r.week.planned ? `${r.week.done}/${r.week.planned}` : ""} />
            <Cell label="الهدف" p={r.salesPct} sub={r.target ? "من هدف الشهر" : "بلا هدف"} />
          </div>
          <div className="hidden text-center md:order-5 md:block"><Trend now={r.score} prev={r.prev} /></div>
        </Link></li>)}</ul>
      {!shown.length && <p className="p-6 text-center text-sm text-[var(--muted)]">{filter === "attention" ? "لا أحد بحاجة إلى متابعة الآن" : "لا توجد نتائج"}</p>}
    </section>
    {gone.length > 0 && <details className="group px-2 text-[13px] text-[var(--muted)]">
      <summary className="inline-flex min-h-11 cursor-pointer items-center gap-2 rounded-2xl px-2 transition hover:text-[var(--ink)]">حسابات منقولة إلى eliteSkin ({gone.length})</summary>
      <ul className="flex flex-wrap gap-2 px-2 pb-2">{gone.map(r => <li key={r.id}><Link href={`/admin/reps/${r.id}${canAdd ? "?tab=account" : ""}`} className="es-btn-soft"><bdi>{r.name}</bdi></Link></li>)}</ul>
    </details>}
  </div>;
}

function Cell({ label, p, sub }: { label: string; p: number | null; sub: string }) {
  return <div className={`rounded-xl px-1 py-1.5 ${rateTone(p)}`}><div className="text-[10.5px] opacity-80">{label}</div><b className="text-sm font-semibold tabular-nums">{p === null ? "—" : `${p}%`}</b>
    {sub && <div className="truncate text-[10px] tabular-nums opacity-80">{sub}</div>}</div>;
}

/** The owner adds a rep: name, email and a password to hand over. His products are given in «المبيعات ← الربط». */
function AddRep() {
  const toast = useToast(); const router = useRouter();
  const [f, setF] = useState({ name: "", email: "", job_title: "MED REP", password: "" }); const [busy, setBusy] = useState(false);
  async function save(e: React.FormEvent) {
    e.preventDefault(); setBusy(true);
    const r = await fetch("/api/admin/users", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ ...f, role: "sales_rep", active: true }) }).catch(() => null);
    const j = r ? await r.json().catch(() => null) : null; setBusy(false);
    if (!r?.ok) { toast(typeof j?.error === "string" ? j.error : "تعذر إضافة المندوب", "error"); return; }
    router.push(`/admin/reps/${j.id}?tab=account`);
  }
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => setF({ ...f, [k]: e.target.value });
  return <form onSubmit={save} className="es-fade mt-4 grid gap-2.5 rounded-2xl bg-[var(--surface-2)] p-3 sm:grid-cols-2 lg:grid-cols-4">
    <input required minLength={2} value={f.name} onChange={set("name")} placeholder="الاسم" aria-label="الاسم" className={FIELD} />
    <input required type="email" value={f.email} onChange={set("email")} placeholder="البريد" aria-label="البريد" dir="ltr" className={FIELD} />
    <input required minLength={8} value={f.password} onChange={set("password")} placeholder="كلمة المرور (8 أحرف أو أكثر)" aria-label="كلمة المرور" dir="ltr" autoComplete="new-password" className={FIELD} />
    <button type="submit" disabled={busy} className="es-btn-accent">{busy ? "جارٍ الحفظ…" : "حفظ"}</button>
  </form>;
}
