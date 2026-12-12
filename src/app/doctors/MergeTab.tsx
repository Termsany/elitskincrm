"use client";
import { useEffect, useState } from "react";
import { useToast } from "@/components/Toast";
import { Icon } from "@/components/Icon";
import { TONE, Empty } from "@/components/ui";
import { api } from "@/lib/api";

type CSide = { id: string; name: string; city: string; doctors: number; visits: number; linked: boolean };
type DSide = { id: string; name: string; clinic_name: string; city: string; phone: string; classification: string; visits: number; last_visit: string | null; rep: string | null; linked: boolean };
type P<S> = { a: string; b: string; strength: "strong" | "possible"; score: number; why: string; sides: [S, S] };
type Data = { clinics: P<CSide>[]; doctors: P<DSide>[] };
type Move = { label: string; n: number };

const score = (s: CSide | DSide) => ("doctors" in s ? s.doctors * 1000 : 0) + (s.linked ? 1e6 : 0) + s.visits;
const fmt = (d: string) => new Intl.DateTimeFormat("ar-EG-u-nu-latn", { day: "numeric", month: "short", timeZone: "UTC" }).format(new Date(`${d}T00:00:00Z`));
const chip = "rounded-full bg-[var(--surface)] px-2 py-0.5";
const EMPTY: Data = { clinics: [], doctors: [] };

/** Owner: «مراجعة التكرارات» — likely duplicate clinics and doctors, best match first. Pick the one to keep (and, for a doctor, which spelling of the name stays), read what moves, then merge; or mark the pair as not the same. */
export default function MergeTab({ onChanged }: { onChanged: () => void }) {
  const toast = useToast();
  const [data, setData] = useState<Data | null>(null);
  const [kind, setKind] = useState<"clinic" | "doctor">("doctor");
  const [keep, setKeep] = useState<Record<string, string>>({});
  const [ask, setAsk] = useState(""); const [moves, setMoves] = useState<Move[] | null>(null); const [busy, setBusy] = useState("");
  const [names, setNames] = useState<Record<string, string>>({});
  const load = () => api<Data>("/api/admin/merge").then(r => setData(r.ok ? r.data : EMPTY));
  useEffect(() => { void load(); }, []);

  const key = (p: { a: string; b: string }) => `${p.a}:${p.b}`;
  const kept = (p: P<CSide> | P<DSide>) => keep[key(p)] || (score(p.sides[1]) > score(p.sides[0]) ? p.sides[1].id : p.sides[0].id);
  const without = (gone: (p: { a: string; b: string }) => boolean) => setData(d => d && ({ clinics: d.clinics.filter(p => !gone(p)), doctors: d.doctors.filter(p => !gone(p)) }));

  async function confirm(p: P<CSide> | P<DSide>) {
    const k = kept(p);
    setAsk(key(p)); setMoves(null);
    const r = await api<{ moves: Move[] }>(`/api/admin/merge?kind=${kind}&keep=${k}&drop=${k === p.a ? p.b : p.a}`);
    if (!r.ok) { setAsk(""); toast(r.error, "error"); return; }
    setMoves(r.data.moves);
  }
  async function merge(p: P<CSide> | P<DSide>) {
    const k = kept(p), dr = k === p.a ? p.b : p.a, name = kind === "doctor" ? names[key(p)] : undefined; setBusy(key(p));
    const r = await api<{ result: { doctors?: number; doctors_merged?: number; followups_closed?: number } }>("/api/admin/merge", { body: { kind, keep: k, drop: dr, ...(name ? { name } : {}) } });
    setBusy(""); setAsk("");
    if (!r.ok) { toast(r.error, "error"); return; }
    toast(kind === "clinic" ? `تم الدمج: نُقل ${r.data.result?.doctors ?? 0} طبيب${r.data.result?.doctors_merged ? ` ودُمج ${r.data.result.doctors_merged} طبيب مكرر` : ""}` : `تم دمج الطبيب ونُقلت زياراته وخططه ومتابعاته${r.data.result?.followups_closed ? ` وأُغلقت ${r.data.result.followups_closed} متابعة زِير بعدها` : ""}`, "success");
    without(x => x.a === dr || x.b === dr); onChanged();
    if (kind === "clinic") void load(); // doctors inside may now pair up
  }
  async function notSame(p: { a: string; b: string }) {
    const r = await api("/api/admin/merge", { method: "PUT", body: { kind, a: p.a, b: p.b } });
    if (!r.ok) { toast(r.error, "error"); return; }
    without(x => key(x) === key(p));
    toast("لن يُقترحا كمكررين مرة أخرى", "info");
  }

  if (!data) return <div className="space-y-3">{[0, 1, 2].map(i => <div key={i} className="es-shimmer h-36 rounded-[26px]" />)}</div>;
  const list: Array<P<CSide> | P<DSide>> = kind === "clinic" ? data.clinics : data.doctors;
  return (
    <div className="space-y-3">
      <div className="es-card">
        <div className="flex flex-wrap items-center gap-3">
          <div className="min-w-0 flex-1"><h2 className="es-card-title">مراجعة التكرارات</h2>
            <p className="mt-0.5 text-xs leading-5 text-[var(--muted)]">سجلات متشابهة مرتبة من الأرجح. اختر السجل الذي سيبقى، فيُنقل إليه كل ما يرتبط بالآخر من زيارات وخطط ومتابعات وربط بدفترة، ويُغلق الآخر ويبقى في السجل دون حذف. لا يُدمج شيء تلقائيًا.</p></div>
          <div className="es-tabs">{([["doctor", `الأطباء (${data.doctors.length})`], ["clinic", `العيادات (${data.clinics.length})`]] as const).map(([k, l]) =>
            <button key={k} type="button" onClick={() => { setKind(k); setAsk(""); }} aria-pressed={kind === k} className={`es-tabpill !h-9 !px-3.5 !text-[13px] ${kind === k ? "" : "!bg-[var(--surface-2)]"}`}>{l}</button>)}</div>
        </div>
      </div>

      {!list.length && <div className="es-card"><Empty title={<>لا يوجد {kind === "clinic" ? "عيادات مكررة" : "أطباء مكررون"}</>} /></div>}
      <div className="grid gap-3 xl:grid-cols-2">
        {list.map((p, i) => { const k = kept(p); const id = key(p); const keepSide = p.sides.find(s => s.id === k)!; const dropSide = p.sides.find(s => s.id !== k)!; return (
          <article key={id} style={{ animationDelay: `${Math.min(i, 10) * 40}ms` }} className="es-card es-card-in">
            <div className="mb-3 flex flex-wrap items-center gap-2">
              <span className={`rounded-full px-2.5 py-0.5 text-[11px] font-semibold ${p.strength === "strong" ? TONE.warn : TONE.mute}`}>{p.strength === "strong" ? "مكرر غالبًا" : "تحقق أولًا"} · <span className="tabular-nums">{p.score}%</span></span>
              <span className="text-xs text-[var(--muted)]">{p.why}</span>
            </div>
            <div className="grid grid-cols-2 gap-2">{p.sides.map(s => { const on = s.id === k; return (
              <button key={s.id} type="button" onClick={() => { setKeep(x => ({ ...x, [id]: s.id })); setNames(x => { const n = { ...x }; delete n[id]; return n; }); if (ask === id) setAsk(""); }} aria-pressed={on}
                className={`rounded-2xl p-3 text-right transition ${on ? "ring-2 ring-[var(--accent-strong)] bg-[var(--accent-soft)]" : "bg-[var(--surface-2)] opacity-80 hover:opacity-100"}`}>
                <div className={`mb-1 flex items-center gap-1 text-[10.5px] font-semibold ${on ? "text-[var(--accent-text)]" : "text-[var(--muted)]"}`}>{on ? <><Icon name="check" size={12} />سيبقى</> : "سيُدمج فيه"}</div>
                <div className="break-words font-semibold text-[var(--ink)]" dir="auto">{s.name}</div>
                <div className="text-[11px] text-[var(--muted)]" dir="auto">{("clinic_name" in s ? [s.clinic_name, s.city] : [s.city]).filter(Boolean).join(" · ") || "—"}</div>
                <div className="mt-2 flex flex-wrap gap-1 text-[10.5px] font-semibold">
                  {"doctors" in s ? <span className={chip}>{s.doctors} طبيب</span> : s.classification && <span className="rounded-full bg-[var(--accent-soft)] px-2 py-0.5 text-[var(--ink)]">فئة {s.classification}</span>}
                  <span className={chip}>{s.visits} زيارة</span>
                  {"last_visit" in s && s.last_visit && <span className={chip}>آخر زيارة {fmt(s.last_visit)}</span>}
                  {"rep" in s && s.rep && <span className={chip} dir="auto">{s.rep}</span>}
                  <span className={`rounded-full px-2 py-0.5 ${s.linked ? TONE.ok : "bg-[var(--surface)] text-[var(--muted)]"}`}>{s.linked ? "مربوط بدفترة" : "غير مربوط بدفترة"}</span>
                  {"phone" in s && s.phone && <span className={chip} dir="ltr">{s.phone}</span>}
                </div>
              </button>); })}</div>
            {ask === id ? <div className="es-pop mt-3 rounded-2xl bg-[var(--accent-soft)] p-3 text-sm">
                <div className="leading-6">سيُغلق «<b dir="auto">{dropSide.name}</b>» ويُنقل ما يرتبط به إلى «<b dir="auto">{keepSide.name}</b>»:</div>
                {!moves ? <div className="es-shimmer mt-2 h-6 rounded-lg" /> : moves.length
                  ? <ul className="mt-2 flex flex-wrap gap-1.5 text-[12px] font-semibold">{moves.map(m => <li key={m.label} className="rounded-full bg-[var(--surface)] px-2.5 py-1"><span className="tabular-nums">{m.n}</span> {m.label}</li>)}</ul>
                  : <div className="mt-2 text-xs text-[var(--muted)]">لا يرتبط به شيء، سيُغلق فقط.</div>}
                {kind === "doctor" && keepSide.name !== dropSide.name && <fieldset className="mt-3">
                  <legend className="mb-1.5 text-[12.5px] font-semibold text-[var(--ink)]">الاسم الذي يبقى</legend>
                  <div className="grid gap-1.5 sm:grid-cols-2">{[keepSide.name, dropSide.name].map(n => { const on = (names[id] ?? keepSide.name) === n; return <label key={n} className={`flex min-h-11 cursor-pointer items-center gap-2 rounded-xl px-3 text-[13px] ${on ? "bg-[var(--surface)] ring-2 ring-[var(--accent-strong)]" : "bg-[var(--surface)] opacity-80"}`}>
                    <input type="radio" name={`name-${id}`} checked={on} onChange={() => setNames(x => ({ ...x, [id]: n }))} className="accent-[var(--accent-strong)]" /><span className="font-medium" dir="auto">{n}</span></label>; })}</div>
                </fieldset>}
                <div className="mt-3 flex gap-2"><button type="button" disabled={busy === id || !moves} onClick={() => void merge(p)} className="min-h-10 flex-1 rounded-xl bg-[var(--accent)] text-sm font-semibold text-[var(--accent-ink)] disabled:opacity-50">{busy === id ? "جارٍ الدمج…" : "تأكيد الدمج"}</button>
                  <button type="button" onClick={() => setAsk("")} className="min-h-10 rounded-xl bg-[var(--surface)] px-4 text-sm font-semibold">إلغاء</button></div>
              </div>
              : <div className="mt-3 flex gap-2"><button type="button" onClick={() => void confirm(p)} className="min-h-10 flex-1 rounded-xl bg-[var(--accent)] text-sm font-semibold text-[var(--accent-ink)]">دمج</button>
                <button type="button" onClick={() => void notSame(p)} className="min-h-10 rounded-xl px-4 text-sm font-semibold text-[var(--muted)] hover:text-[var(--ink)]">ليسا مكررين</button></div>}
          </article>); })}
      </div>
    </div>
  );
}
