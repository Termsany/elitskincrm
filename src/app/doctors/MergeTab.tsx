"use client";
import { useEffect, useState } from "react";
import { useToast } from "@/components/Toast";
import { Icon } from "@/components/Icon";
import { TONE, EmptyBox } from "@/components/ui";

type CSide = { id: string; name: string; city: string; doctors: number; visits: number; linked: boolean };
type DSide = { id: string; name: string; clinic_name: string; city: string; phone: string; classification: string; visits: number; last_visit: string | null };
type P<S> = { a: string; b: string; strength: "strong" | "possible"; why: string; sides: [S, S] };
type Data = { clinics: P<CSide>[]; doctors: P<DSide>[] };

const score = (s: CSide | DSide) => ("linked" in s ? (s.linked ? 1e6 : 0) + s.doctors * 1000 : 0) + s.visits;
const fmt = (d: string | null) => d ? new Intl.DateTimeFormat("ar-EG-u-nu-latn", { day: "numeric", month: "short", timeZone: "UTC" }).format(new Date(`${d}T00:00:00Z`)) : "—";

/** Admin: likely duplicate clinics and doctors — pick the one to keep, merge, or mark as "not the same". */
export default function MergeTab({ onChanged }: { onChanged: () => void }) {
  const toast = useToast();
  const [data, setData] = useState<Data | null>(null);
  const [kind, setKind] = useState<"clinic" | "doctor">("clinic");
  const [keep, setKeep] = useState<Record<string, string>>({});
  const [ask, setAsk] = useState(""); const [busy, setBusy] = useState("");
  useEffect(() => { fetch("/api/admin/merge").then(r => r.ok ? r.json() : null).then(j => setData(j || { clinics: [], doctors: [] })).catch(() => setData({ clinics: [], doctors: [] })); }, []);

  const key = (p: { a: string; b: string }) => `${p.a}:${p.b}`;
  const kept = (p: P<CSide> | P<DSide>) => keep[key(p)] || (score(p.sides[1]) > score(p.sides[0]) ? p.sides[1].id : p.sides[0].id);
  const drop = (gone: string[]) => setData(d => d && ({ clinics: d.clinics.filter(p => !gone.includes(p.a) && !gone.includes(p.b)), doctors: d.doctors.filter(p => !gone.includes(p.a) && !gone.includes(p.b)) }));

  async function merge(p: P<CSide> | P<DSide>) {
    const k = kept(p), dr = k === p.a ? p.b : p.a; setBusy(key(p));
    const r = await fetch("/api/admin/merge", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ kind, keep: k, drop: dr }) });
    const j = await r.json().catch(() => null); setBusy(""); setAsk("");
    if (!r.ok) { toast(j?.error || "تعذر الدمج", "error"); return; }
    toast(kind === "clinic" ? `تم الدمج: نُقل ${j.result?.doctors ?? 0} طبيب${j.result?.doctors_merged ? ` ودُمج ${j.result.doctors_merged} طبيب مكرر` : ""}` : "تم دمج الطبيب ونُقلت زياراته وخططه ومتابعاته", "success");
    drop([dr]); onChanged();
    if (kind === "clinic") fetch("/api/admin/merge").then(r2 => r2.ok ? r2.json() : null).then(x => x && setData(x)).catch(() => {}); // doctors inside may now pair up
  }
  async function notSame(p: { a: string; b: string }) {
    const r = await fetch("/api/admin/merge", { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ kind, a: p.a, b: p.b }) });
    if (!r.ok) { toast("تعذر الحفظ", "error"); return; }
    setData(d => d && (kind === "clinic" ? { ...d, clinics: d.clinics.filter(x => key(x) !== key(p)) } : { ...d, doctors: d.doctors.filter(x => key(x) !== key(p)) }));
    toast("لن يظهرا كمكرر مرة أخرى", "info");
  }

  if (!data) return <div className="space-y-3">{[0, 1, 2].map(i => <div key={i} className="es-shimmer h-36 rounded-[26px]" />)}</div>;
  const list: Array<P<CSide> | P<DSide>> = kind === "clinic" ? data.clinics : data.doctors;
  return (
    <div className="space-y-3">
      <div className="es-card">
        <div className="flex flex-wrap items-center gap-3">
          <div className="min-w-0 flex-1"><h2 className="es-card-title">دمج المكرر</h2>
            <p className="mt-0.5 text-xs leading-5 text-[var(--muted)]">اختر السجل الذي سيبقى، وسيُنقل إليه كل ما يرتبط بالآخر: الأطباء والزيارات والخطط والمتابعات وربط دفترة. يُغلق الآخر ويبقى في السجل دون حذف.</p></div>
          <div className="es-tabs">{([["clinic", `العيادات (${data.clinics.length})`], ["doctor", `الأطباء (${data.doctors.length})`]] as const).map(([k, l]) =>
            <button key={k} type="button" onClick={() => { setKind(k); setAsk(""); }} aria-pressed={kind === k} className={`es-tabpill !h-9 !px-3.5 !text-[13px] ${kind === k ? "" : "!bg-[var(--surface-2)]"}`}>{l}</button>)}</div>
        </div>
      </div>

      {!list.length && <div className="es-card"><EmptyBox>لا يوجد {kind === "clinic" ? "عيادات مكررة" : "أطباء مكررون"}</EmptyBox></div>}
      <div className="grid gap-3 xl:grid-cols-2">
        {list.map((p, i) => { const k = kept(p); const id = key(p); const keepSide = p.sides.find(s => s.id === k)!; const dropSide = p.sides.find(s => s.id !== k)!; return (
          <article key={id} style={{ animationDelay: `${Math.min(i, 10) * 40}ms` }} className="es-card es-card-in">
            <div className="mb-3 flex flex-wrap items-center gap-2">
              <span className={`rounded-full px-2.5 py-0.5 text-[11px] font-semibold ${p.strength === "strong" ? TONE.warn : TONE.mute}`}>{p.strength === "strong" ? "مكرر غالباً" : "تحقق أولًا"}</span>
              <span className="text-xs text-[var(--muted)]">{p.why}</span>
            </div>
            <div className="grid grid-cols-2 gap-2">{p.sides.map(s => { const on = s.id === k; return (
              <button key={s.id} type="button" onClick={() => setKeep(x => ({ ...x, [id]: s.id }))} aria-pressed={on}
                className={`rounded-2xl p-3 text-right transition ${on ? "ring-2 ring-[var(--accent-strong)] bg-[var(--accent-soft)]" : "bg-[var(--surface-2)] opacity-80 hover:opacity-100"}`}>
                <div className={`mb-1 flex items-center gap-1 text-[10.5px] font-semibold ${on ? "text-[var(--accent-text)]" : "text-[var(--muted)]"}`}>{on ? <><Icon name="check" size={12} />سيبقى</> : "سيُدمج فيه"}</div>
                <div className="break-words font-semibold text-[var(--ink)]" dir="auto">{s.name}</div>
                {"doctors" in s ? <>
                  <div className="text-[11px] text-[var(--muted)]" dir="auto">{s.city || "—"}</div>
                  <div className="mt-2 flex flex-wrap gap-1 text-[10.5px] font-semibold"><span className="rounded-full bg-[var(--surface)] px-2 py-0.5">{s.doctors} طبيب</span><span className="rounded-full bg-[var(--surface)] px-2 py-0.5">{s.visits} زيارة</span>
                    <span className={`rounded-full px-2 py-0.5 ${s.linked ? TONE.ok : "bg-[var(--surface)] text-[var(--muted)]"}`}>{s.linked ? "مربوطة بدفترة" : "غير مربوطة"}</span></div>
                </> : <>
                  <div className="text-[11px] text-[var(--muted)]" dir="auto">{[s.clinic_name, s.city].filter(Boolean).join(" · ") || "—"}</div>
                  <div className="mt-2 flex flex-wrap gap-1 text-[10.5px] font-semibold">{s.classification && <span className="rounded-full bg-[var(--accent-soft)] px-2 py-0.5 text-[var(--ink)]">فئة {s.classification}</span>}<span className="rounded-full bg-[var(--surface)] px-2 py-0.5">{s.visits} زيارة</span>
                    <span className="rounded-full bg-[var(--surface)] px-2 py-0.5">آخر زيارة {fmt(s.last_visit)}</span>{s.phone && <span className="rounded-full bg-[var(--surface)] px-2 py-0.5" dir="ltr">{s.phone}</span>}</div>
                </>}
              </button>); })}</div>
            {ask === id ? <div className="es-pop mt-3 rounded-2xl bg-[var(--accent-soft)] p-3 text-sm">
                <div className="leading-6">«<b dir="auto">{dropSide.name}</b>» سيُغلق، وسيُنقل{"doctors" in dropSide ? ` ${dropSide.doctors} طبيب و${dropSide.visits} زيارة` : ` ${dropSide.visits} زيارة وخططه ومتابعاته`} إلى «<b dir="auto">{keepSide.name}</b>». هل أنت متأكد؟</div>
                <div className="mt-2 flex gap-2"><button type="button" disabled={busy === id} onClick={() => void merge(p)} className="min-h-10 flex-1 rounded-xl bg-[var(--accent)] text-sm font-semibold text-[var(--accent-ink)] disabled:opacity-50">{busy === id ? "جارٍ الدمج…" : "نعم، ادمج"}</button>
                  <button type="button" onClick={() => setAsk("")} className="min-h-10 rounded-xl bg-[var(--surface)] px-4 text-sm font-semibold">لا</button></div>
              </div>
              : <div className="mt-3 flex gap-2"><button type="button" onClick={() => setAsk(id)} className="min-h-10 flex-1 rounded-xl bg-[var(--accent)] text-sm font-semibold text-[var(--accent-ink)]">ادمج</button>
                <button type="button" onClick={() => void notSame(p)} className="min-h-10 rounded-xl px-4 text-sm font-semibold text-[var(--muted)] hover:text-[var(--ink)]">ليس مكررًا</button></div>}
          </article>); })}
      </div>
    </div>
  );
}
