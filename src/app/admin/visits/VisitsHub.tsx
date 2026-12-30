"use client";
import { setUrlParam } from "@/lib/url-state";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { useToast } from "@/components/Toast";
import { api } from "@/lib/api";
import VisitPanel from "./VisitPanel";
import ReconcileTab from "./ReconcileTab";
import ClinicCoverage from "./ClinicCoverage";
import { BAND, REACT, Ring, DayStrip, Bars, fd, ago, secs, L } from "./viz";
import { isDoneStatus } from "@/lib/visit-workflow";
import { Icon } from "@/components/Icon";
import ReportLink from "@/components/ReportLink";
import { Empty, FIELD, Pill, TONE } from "@/components/ui";

type Tab = "today" | "visits" | "insights" | "match" | "reports";
type Opt = { id: string; name: string };
type V = { id: string; visited_at: string; day: string; hm: string; status: string; notes: string; rep_id: string; rep_name: string; doctor_id: string; doctor_name: string; clinic_name: string; city: string; classification: string | null; presented: Array<{ product_id: string; name: string; reaction: string }>; samples: number; orders: number; detail_sec: number; planned: boolean; rating: number | null; score: number | null; band: string | null; flags: Array<{ code: string; label: string; tone: string }>; burst_size: number; burst_clinics: number; distance_m: number | null; follow_up_at: string | null; attachments: number };
type Sum = { kpi: Record<string, number>; bands: Record<string, number>; reps: Array<Record<string, any>>; products: Array<Record<string, any>>; days: Array<{ day: string; visits: number; avgQuality: number }>; classes: Record<string, number> };
type Board = { date: string; summary: Record<string, number>; planned: number; done: number; board: Array<{ rep_id: string; rep_name: string; state: string; planned: number; done: number; visits: number; sinceMin: number | null; first: string | null; last: string | null; avgQuality: number | null; redFlags: number; timeline: any[]; plan: Array<{ doctor_name: string; done: boolean; classification: string }> }> };

const card = "es-card";
const ghost = "es-btn-soft !min-h-10 !rounded-xl !px-3.5 !text-sm disabled:opacity-50";
const primary = "es-btn-accent !min-h-10 !rounded-xl !px-3.5 !text-sm disabled:opacity-50";
const field = `${FIELD} !h-10 !w-auto !rounded-xl`;
/** Segmented control: pills on a soft track, the active one raised. */
const seg = (on: boolean) => `shrink-0 rounded-lg px-3 py-1.5 text-xs font-medium transition ${on ? "bg-[var(--surface)] text-[var(--ink)]" : "text-[var(--muted)] hover:text-[var(--ink)]"}`;
const PERIODS: Array<[string, string]> = [["today", "اليوم"], ["yesterday", "أمس"], ["week", "هذا الأسبوع"], ["7d", "آخر 7 أيام"], ["month", "هذا الشهر"], ["30d", "آخر 30 يوم"], ["custom", "فترة مخصصة"]];
const STATE: Record<string, { label: string; dot: string; chip: string }> = {
  active: { label: "نشط", dot: "bg-[var(--accent-strong)] animate-pulse", chip: TONE.ok },
  paused: { label: "متوقف منذ فترة", dot: "bg-[var(--warn)]", chip: TONE.warn },
  done: { label: "أنهى خطته", dot: "bg-[var(--accent)]", chip: TONE.ok },
  idle: { label: "لم يسجّل اليوم", dot: "bg-[var(--surface-3)]", chip: TONE.mute },
  off: { label: "إجازة أو عمل مكتبي", dot: "bg-[var(--surface-3)]", chip: TONE.mute },
};
const FLAGS: Array<[string, string]> = [["review", "تحتاج إلى مراجعة"], ["any", "أي تنبيه مهم"], ["burst", "تسجيل جماعي"], ["rapid", "تسجيل متتابع سريع"], ["far", "بعيد عن العيادة"], ["no_gps", "بدون موقع"], ["no_notes", "بدون ملاحظات"], ["no_products", "بدون منتجات"]];

function useDevice() { const [w, setW] = useState(1400); useEffect(() => { const f = () => setW(window.innerWidth); f(); window.addEventListener("resize", f); return () => window.removeEventListener("resize", f); }, []); return w < 768 ? "phone" : w < 1280 ? "tablet" : "desktop"; }
const tile = "rounded-2xl bg-[var(--surface-2)] p-4 text-right transition hover:bg-[var(--surface-3)]";
const initials = (n: string) => n.split(/\s+/).map(x => x[0]).slice(0, 2).join("").toUpperCase();

export default function VisitsHub({ owner = false, reps, products, initialTab, initialVisit, initialRepId, initialDay, initialFlag = "", initialPeriod = "" }: { owner?: boolean; initialFlag?: string; initialPeriod?: string; reps: Opt[]; products: Opt[]; initialTab?: string; initialVisit?: string; initialRepId?: string; initialDay?: string }) {
  const toast = useToast(); const router = useRouter(); const device = useDevice();
  const [tab, setTab] = useState<Tab>((["today", "visits", "insights", "match", "reports"].includes(initialTab || "") ? initialTab : initialRepId || initialVisit ? "visits" : "today") as Tab);
  const [sel, setSel] = useState<string | null>(initialVisit || null);
  // today
  const [board, setBoard] = useState<Board | null>(null);
  const loadToday = useCallback(async () => { const j = await fetch("/api/admin/visits/today", { cache: "no-store" }).then(r => r.json()).catch(() => null); if (j?.board) setBoard(j); }, []);
  useEffect(() => { void loadToday(); const t = setInterval(() => { if (document.visibilityState === "visible") void loadToday(); }, 60000); return () => clearInterval(t); }, [loadToday]);
  // visits explorer
  const [period, setPeriod] = useState(initialDay ? "custom" : PERIODS.some(x => x[0] === initialPeriod && x[0] !== "custom") ? initialPeriod : "week"); const [from, setFrom] = useState(initialDay || ""); const [to, setTo] = useState(initialDay || "");
  const [repId, setRepId] = useState(initialRepId || ""); const [q, setQ] = useState(""); const [qLive, setQLive] = useState("");
  const [f, setF] = useState<Record<string, string>>({ cls: "", productId: "", reaction: "", planned: "", band: "", flag: FLAGS.some(x => x[0] === initialFlag) ? initialFlag : "" });
  const [more, setMore] = useState(false); const [view, setView] = useState<"list" | "day">(initialDay && initialRepId ? "day" : "list");
  const [data, setData] = useState<{ from: string; to: string; visits: V[]; summary: Sum; overall: Record<string, number>; adherence: Array<{ rep_id: string; planned: number; done: number }>; capped: number | null } | null>(null);
  const [loading, setLoading] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const qs = useMemo(() => { const p = new URLSearchParams({ period }); if (period === "custom" && from && to) { p.set("from", from); p.set("to", to); } if (repId) p.set("repId", repId); if (qLive) p.set("q", qLive); for (const [k, v] of Object.entries(f)) if (v) p.set(k, v); return p.toString(); }, [period, from, to, repId, qLive, f]);
  const load = useCallback(async () => { if (period === "custom" && (!from || !to)) return; setLoading(true); try { const j = await fetch(`/api/admin/visits/intel?${qs}`, { cache: "no-store" }).then(r => r.json()); if (j?.visits) setData(j); } catch { toast("تعذر التحميل", "error"); } finally { setLoading(false); } }, [qs]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (tab === "visits" || tab === "insights") void load(); }, [load, tab]);
  useEffect(() => { document.body.style.overflow = sel && device !== "desktop" ? "hidden" : ""; return () => { document.body.style.overflow = ""; }; }, [sel, device]);
  const activeFilters = Object.entries(f).filter(([, v]) => v);
  const dayVisits = useMemo(() => (data?.visits || []).filter(v => isDoneStatus(v.status)).sort((a, b) => a.visited_at < b.visited_at ? -1 : 1), [data]);
  const goRepDay = (rid: string, day: string) => { setRepId(rid); setPeriod("custom"); setFrom(day); setTo(day); setView("day"); setTab("visits"); };
  // reports
  const [rp, setRp] = useState("week"); const [rf, setRf] = useState(""); const [rt, setRt] = useState(""); const [rRep, setRRep] = useState(""); const [rBusy, setRBusy] = useState(""); const [saved, setSaved] = useState<any[]>([]);
  const rQs = () => { const p = new URLSearchParams({ period: rp }); if (rp === "custom") { p.set("from", rf); p.set("to", rt); } if (rRep) p.set("repId", rRep); return p.toString(); };
  const loadSaved = useCallback(async () => { const j = await fetch(`/api/library?folder=${encodeURIComponent("تقارير الزيارات")}`, { cache: "no-store" }).then(r => r.json()).catch(() => null); if (j?.files) setSaved(j.files.slice(0, 8)); }, []);
  useEffect(() => { if (tab === "reports") void loadSaved(); }, [tab, loadSaved]);

  /* ───── visit row ───── */
  const row = (v: V) => { const red = v.flags.filter(x => x.tone === "red"); const on = sel === v.id; return <button key={v.id} onClick={() => setSel(v.id)} className={`group flex w-full items-center gap-3 rounded-[20px] bg-[var(--surface)] p-3 text-right transition hover:bg-[var(--surface-3)] ${on ? "ring-2 ring-[var(--accent-strong)]" : red.length ? "ring-1 ring-[color-mix(in_oklab,var(--danger)_35%,transparent)]" : ""} ${v.status === "cancelled" ? "opacity-60" : ""}`}>
    <Ring value={v.score} band={v.band} size={46} />
    <div className="min-w-0 flex-1">
      <div className="flex items-center gap-1.5"><span className="truncate text-sm font-medium text-[var(--ink)]" dir="auto">{v.doctor_name}</span>{v.classification && <span className="shrink-0 rounded-md bg-[var(--surface-2)] px-1.5 text-[10.5px] font-semibold text-[var(--ink-soft)]">{v.classification}</span>}{v.rating ? <span className="shrink-0 text-[11px] text-[var(--warn)]" aria-label={`تقييم ${v.rating} من 5`}>{"★".repeat(v.rating)}</span> : null}</div>
      <div className="truncate text-[11px] text-[var(--muted)]">{v.clinic_name}{v.city ? ` · ${v.city}` : ""} · <b className="font-medium text-[var(--ink-soft)]">{v.rep_name}</b></div>
      <div className="mt-1.5 flex flex-wrap items-center gap-1">
        {v.status === "cancelled" ? <Pill tone="bad">ملغاة</Pill> : <Pill tone={v.planned ? "ok" : "mute"}>{v.planned ? "في الخطة" : "خارج الخطة"}</Pill>}
        {v.presented.slice(0, device === "phone" ? 2 : 4).map(p => <Pill key={p.product_id} tone={REACT[p.reaction]?.tone || "mute"}><span dir="auto">{p.name}</span></Pill>)}
        {v.detail_sec > 0 && <Pill tone="ok"><Icon name="library" size={12} />{secs(v.detail_sec)}</Pill>}
        {v.samples > 0 && <Pill><Icon name="samples" size={12} />{v.samples}</Pill>}
        {red.map(x => <Pill key={x.code} tone="bad"><Icon name="flag" size={12} />{x.code === "burst" ? "تسجيل جماعي" : "بعيد عن العيادة"}</Pill>)}
      </div>
    </div>
    <div className="shrink-0 text-left"><div className="text-sm font-medium tabular-nums text-[var(--ink)]">{v.hm}</div><div className="text-[10px] text-[var(--muted)]">{fd(v.day)}</div></div>
  </button>; };

  /* ───── today ───── */
  const today = <div className="space-y-3">
    {!board ? <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">{[0, 1, 2].map(i => <div key={i} className="es-shimmer h-52 rounded-[24px]" />)}</div> : <>
      <div className="grid grid-cols-2 gap-2 lg:grid-cols-5">
        {[["زيارات اليوم", board.summary.visits, `${board.summary.doctors} طبيب`], ["من الخطة", board.planned ? `${board.done}/${board.planned}` : "—", board.planned ? `${Math.round(board.done / board.planned * 100)}% التزام` : "لا توجد خطط معتمدة"], ["متوسط الجودة", board.summary.avgQuality || "—", "من 100"], ["مناديب نشطون", board.board.filter(b => b.state === "active").length, `من ${board.board.length}`], ["تنبيهات مهمة", board.summary.redFlags, board.summary.redFlags ? "تحتاج إلى متابعة" : "لا توجد تنبيهات"]].map(([l, v, s], i) =>
          <div key={i} className={`${card} !p-4 ${i === 0 ? "col-span-2 lg:col-span-1" : ""}`}><div className="text-[12px] text-[var(--muted)]">{l}</div><div className={`es-num es-num-md mt-1 ${i === 4 && Number(v) > 0 ? "!text-[var(--danger)]" : ""}`}>{v}</div><div className="mt-1 truncate text-[11.5px] text-[var(--muted)]">{s}</div></div>)}
      </div>
      <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
        {board.board.filter(b => (b.state !== "idle" && b.state !== "off") || b.planned > 0).map(b => { const st = STATE[b.state]; const pct = b.planned ? Math.round(b.done / b.planned * 100) : null; return <div key={b.rep_id} className={`${card} group`}>
          <div className="flex items-start gap-3">
            <div className="relative"><div className="es-avatar h-12 w-12">{initials(b.rep_name)}</div><span className={`absolute -bottom-0.5 -left-0.5 h-3.5 w-3.5 rounded-full border-2 border-[var(--surface)] ${st.dot}`} /></div>
            <div className="min-w-0 flex-1"><div className="truncate font-medium text-[var(--ink)]" dir="auto">{b.rep_name}</div><span className={`mt-1 inline-block rounded-full px-2 py-0.5 text-[11px] font-medium ${st.chip}`}>{st.label}{b.state === "active" || b.state === "paused" ? ` · آخر زيارة ${ago(b.sinceMin)}` : ""}</span></div>
            {pct !== null ? <Ring value={pct} size={50} label="الخطة" /> : <Ring value={b.avgQuality} size={50} label="الجودة" />}
          </div>
          <div className="mt-3 grid grid-cols-3 gap-1.5 text-center">
            <div className="rounded-xl bg-[var(--surface-2)] p-2"><div className="font-medium tabular-nums text-[var(--ink)]">{b.visits}</div><div className="text-[10px] text-[var(--muted)]">زيارة</div></div>
            <div className="rounded-xl bg-[var(--surface-2)] p-2"><div className="font-medium tabular-nums text-[var(--ink)]">{b.planned ? `${b.done}/${b.planned}` : "—"}</div><div className="text-[10px] text-[var(--muted)]">الخطة</div></div>
            <div className="rounded-xl bg-[var(--surface-2)] p-2"><div className={`font-medium tabular-nums ${b.avgQuality !== null ? (b.avgQuality >= 75 ? "text-[var(--accent-text)]" : b.avgQuality >= 50 ? "text-[var(--warn)]" : "text-[var(--danger)]") : "text-[var(--ink)]"}`}>{b.avgQuality ?? "—"}</div><div className="text-[10px] text-[var(--muted)]">جودة</div></div>
          </div>
          <div className="mt-3 px-1 pb-3"><DayStrip items={b.timeline.map(t => ({ ...t }))} onPick={id => setSel(id)} /></div>
          {b.plan.length > 0 && <div className="mt-2 flex flex-wrap gap-1">{b.plan.slice(0, 8).map((p, i) => <span key={i} className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10.5px] font-medium ${p.done ? TONE.ok : TONE.mute}`} dir="auto">{p.done && <Icon name="check" size={11} />}{p.doctor_name}</span>)}{b.plan.length > 8 && <span className="text-[10px] text-[var(--muted)]">+{b.plan.length - 8}</span>}</div>}
          {b.redFlags > 0 && <div className={`mt-2 flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-[11.5px] font-medium ${TONE.bad}`}><Icon name="flag" size={13} />{b.redFlags} زيارة تحتاج إلى مراجعة</div>}
          <div className="mt-3 flex gap-2"><button onClick={() => goRepDay(b.rep_id, board.date)} className={`${primary} flex-1 !min-h-9 !text-xs`}>تفاصيل يومه</button>{b.first && <span className="self-center text-[10.5px] tabular-nums text-[var(--muted)]" dir="ltr">{b.first} – {b.last}</span>}</div>
        </div>; })}
      </div>
      {board.board.some(b => b.state === "idle" && !b.planned) && <div className={`${card} flex flex-wrap items-center gap-2 p-3`}><span className="text-xs font-medium text-[var(--muted)]">لم يسجلوا زيارات اليوم:</span>{board.board.filter(b => b.state === "idle" && !b.planned).map(b => <button key={b.rep_id} onClick={() => { setRepId(b.rep_id); setPeriod("week"); setView("day"); setTab("visits"); }} className="flex items-center gap-1.5 rounded-full bg-[var(--surface-2)] py-1 pl-3 pr-1 text-xs font-medium text-[var(--ink)] hover:bg-[var(--surface-3)]" title="آخر أيامه"><span className="flex h-6 w-6 items-center justify-center rounded-full bg-[var(--surface-3)] text-[10px] text-[var(--ink-soft)]">{initials(b.rep_name)}</span>{b.rep_name}</button>)}</div>}
      <div className="text-center text-[11px] text-[var(--muted)]">يتحدّث تلقائيًا كل دقيقة · {new Date().toLocaleTimeString(L, { hour: "numeric", minute: "2-digit" })}</div>
    </>}
  </div>;

  /* ───── filters ───── */
  const filterBar = <div className={`${card} space-y-2 !p-2.5`}>
    <div className="flex flex-wrap items-center gap-2">
      <div className="flex max-w-full overflow-x-auto rounded-xl bg-[var(--surface-2)] p-1">{PERIODS.map(([k, l]) => <button key={k} type="button" aria-pressed={period === k} onClick={() => setPeriod(k)} className={seg(period === k)}>{l}</button>)}</div>
      {period === "custom" && <div className="flex items-center gap-1"><input type="date" value={from} onChange={e => setFrom(e.target.value)} className={field} /><span className="text-xs text-[var(--muted)]">إلى</span><input type="date" value={to} onChange={e => setTo(e.target.value)} className={field} /></div>}
      <select value={repId} onChange={e => setRepId(e.target.value)} className={field}><option value="">كل المناديب</option>{reps.map(r => <option key={r.id} value={r.id}>{r.name}</option>)}</select>
      <input value={q} onChange={e => { setQ(e.target.value); if (timer.current) clearTimeout(timer.current); const x = e.target.value; timer.current = setTimeout(() => setQLive(x.trim()), 300); }} placeholder="بحث: طبيب، عيادة، مدينة، ملاحظة" aria-label="بحث في الزيارات" className={`${field} min-w-[160px] flex-1`} />
      <button type="button" aria-expanded={more} onClick={() => setMore(m => !m)} className={`${ghost} ${activeFilters.length ? "!bg-[var(--accent-soft)] !text-[var(--accent-text)]" : ""}`}><Icon name="filter" size={16} />فلاتر{activeFilters.length ? ` (${activeFilters.length})` : ""}</button>
    </div>
    {more && <div className="grid gap-2 pt-1 sm:grid-cols-3 lg:grid-cols-6">
      <select value={f.flag} onChange={e => setF({ ...f, flag: e.target.value })} className={field}><option value="">كل التنبيهات</option>{FLAGS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select>
      <select value={f.band} onChange={e => setF({ ...f, band: e.target.value })} className={field}><option value="">كل مستويات الجودة</option><option value="excellent">ممتازة (75+)</option><option value="good">جيدة (50–74)</option><option value="weak">ضعيفة (&lt;50)</option></select>
      <select value={f.planned} onChange={e => setF({ ...f, planned: e.target.value })} className={field}><option value="">الخطة: الكل</option><option value="yes">في الخطة</option><option value="no">خارج الخطة</option></select>
      <select value={f.cls} onChange={e => setF({ ...f, cls: e.target.value })} className={field}><option value="">كل التصنيفات</option><option value="A">A</option><option value="B">B</option><option value="C">C</option></select>
      <select value={f.productId} onChange={e => setF({ ...f, productId: e.target.value })} className={field}><option value="">كل المنتجات</option>{products.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}</select>
      <select value={f.reaction} onChange={e => setF({ ...f, reaction: e.target.value })} className={field}><option value="">كل ردود الفعل</option>{Object.entries(REACT).map(([k, r]) => <option key={k} value={k}>{r.label}</option>)}</select>
    </div>}
    {activeFilters.length > 0 && <div className="flex flex-wrap gap-1.5">{activeFilters.map(([k, v]) => <button key={k} onClick={() => setF({ ...f, [k]: "" })} className={`inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-[11.5px] font-medium ${TONE.ok}`}>{k === "flag" ? FLAGS.find(x => x[0] === v)?.[1] : k === "band" ? BAND[v]?.label : k === "planned" ? (v === "yes" ? "في الخطة" : "خارج الخطة") : k === "productId" ? products.find(p => p.id === v)?.name : k === "reaction" ? REACT[v]?.label : v}<Icon name="x" size={12} /></button>)}<button onClick={() => setF({ cls: "", productId: "", reaction: "", planned: "", band: "", flag: "" })} className="text-[11.5px] font-medium text-[var(--muted)] hover:text-[var(--ink)]">مسح الكل</button></div>}
  </div>;

  const k = data?.summary.kpi;
  const kpis = k && <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 xl:grid-cols-6">
    {[["زيارات", k.visits, `${k.doctors} طبيب · ${k.clinics} عيادة`, ""], ["متوسط الجودة", k.avgQuality, `${data!.summary.bands.excellent} ممتازة · ${data!.summary.bands.weak} ضعيفة`, k.avgQuality >= 75 ? "" : k.avgQuality >= 50 ? "!text-[var(--warn)]" : "!text-[var(--danger)]"], ...(() => { const a = data!.adherence.reduce((x, y) => ({ p: x.p + y.planned, d: x.d + y.done }), { p: 0, d: 0 });
      // the same number as the home page: planned visits done ÷ planned; the share of done visits that were planned is the line below
      return [["الالتزام بالخطة", a.p ? `${Math.round(a.d / a.p * 100)}%` : "—", a.p ? `${a.d} من ${a.p} · ${k.plannedPct}% من الزيارات بخطة` : "لا توجد خطط معتمدة", ""]]; })(), ["اهتمام بالمنتجات", `${k.positivePct}%`, `${k.presented} عرض · ${k.detailMin} د بروشور`, ""], ["عينات / طلبات", `${k.samples} / ${k.orders}`, `${k.followups} متابعة`, ""], ["تنبيهات مهمة", k.redFlags, `${k.bursts} جماعي · ${k.far} بعيد`, k.redFlags ? "!text-[var(--danger)]" : ""]].map(([l, v, s, tone], i) =>
      <button key={i} onClick={() => i === 5 && setF({ ...f, flag: f.flag === "any" ? "" : "any" })} className={`${card} !p-3.5 text-right ${i === 5 ? "hover:bg-[var(--surface-3)]" : "cursor-default"}`}><div className="text-[11.5px] text-[var(--muted)]">{l}</div><div className={`es-num !text-[26px] mt-1 ${tone}`}>{v}</div><div className="mt-1 truncate text-[11px] text-[var(--muted)]">{s}</div></button>)}
  </div>;

  /* ───── rep day timeline ───── */
  // the coach opens his field coaching ride on this rep's day (the same day reopens the same ride)
  const startRide = async (day: string) => {
    const r = await api<{ id: string }>("/api/coaching", { body: { repId, day } });
    if (r.ok) router.push(`/coaching/${r.data.id}`); else toast(r.error, "error");
  };
  const dayView = (() => {
    if (!repId) return <div className={`${card} p-8 text-center`}><div className="mx-auto grid h-12 w-12 place-items-center rounded-2xl bg-[var(--surface-2)] text-[var(--ink-soft)]"><Icon name="reps" size={22} /></div><div className="mt-3 font-medium text-[var(--ink)]">اختر مندوبًا لعرض يومه</div><div className="mt-3 flex flex-wrap justify-center gap-2">{reps.map(r => <button key={r.id} onClick={() => setRepId(r.id)} className={ghost}>{r.name}</button>)}</div></div>;
    const days = [...new Set(dayVisits.map(v => v.day))];
    if (!days.length) return <div className="es-card"><Empty title="لا توجد زيارات في هذه الفترة" /></div>;
    return <div className="space-y-4">{days.map(day => { const list = dayVisits.filter(v => v.day === day); return <div key={day} className={card}>
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2"><h3 className="es-card-title">{fd(day, { weekday: "long", day: "numeric", month: "long" })}</h3><div className="flex flex-wrap items-center gap-1.5"><Pill>{list.length} زيارة</Pill><Pill><span dir="ltr">{list[0].hm} – {list[list.length - 1].hm}</span></Pill>
        <button type="button" onClick={() => void startRide(day)} className="inline-flex h-8 items-center gap-1.5 rounded-xl bg-[var(--accent-soft)] px-3 text-[12px] font-medium text-[var(--accent-text)] hover:brightness-95"><Icon name="trophy" size={14} />مرافقة ميدانية</button></div></div>
      <div className="mb-4 px-1 pb-3"><DayStrip items={list.map(v => ({ id: v.id, hm: v.hm, doctor: v.doctor_name, band: v.band, red: v.flags.some(x => x.tone === "red"), planned: v.planned }))} onPick={setSel} /></div>
      <div className="relative space-y-0 pr-5 before:absolute before:right-[9px] before:top-3 before:bottom-3 before:w-0.5 before:bg-[var(--surface-3)]">
        {list.map((v, i) => { const prev = list[i - 1]; const gap = prev ? Math.round((new Date(v.visited_at).getTime() - new Date(prev.visited_at).getTime()) / 60000) : 0; const burstStart = v.burst_clinics >= 3 && !(prev && prev.burst_clinics >= 3);
          return <div key={v.id}>
            {prev && gap >= 45 && <div className="relative flex items-center gap-1 py-1.5 pr-2 text-[11px] text-[var(--muted)]"><Icon name="time" size={12} />فاصل {gap >= 60 ? `${Math.floor(gap / 60)} س ${gap % 60 ? `${gap % 60} د` : ""}` : `${gap} د`}</div>}
            {burstStart ? <div className={`relative mb-1 mt-2 flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-[11.5px] font-medium ${TONE.bad}`}><Icon name="flag" size={13} className="shrink-0" />سُجّلت هذه الزيارات متتالية من المكان نفسه لعيادات مختلفة</div> : null}
            <div className="relative py-1"><span className={`absolute -right-5 top-1/2 h-4 w-4 -translate-y-1/2 rounded-full border-[3px] border-[var(--surface)] ${v.flags.some(x => x.tone === "red") ? "bg-[var(--danger)]" : v.band ? BAND[v.band].bar : "bg-[var(--surface-3)]"}`} />{row(v)}</div>
          </div>; })}
      </div>
    </div>; })}</div>;
  })();

  const visitsTab = <div className="space-y-3">
    {filterBar}{kpis}
    <div className="flex items-center justify-between px-1"><div className="flex rounded-xl bg-[var(--surface-2)] p-1">{([["list", "قائمة"], ["day", "يوم المندوب"]] as const).map(([k2, l]) => <button key={k2} type="button" aria-pressed={view === k2} onClick={() => setView(k2)} className={seg(view === k2)}>{l}</button>)}</div><span className="text-xs text-[var(--muted)]">{loading ? "جارٍ التحميل…" : data ? `${data.visits.length} زيارة · ${fd(data.from, { day: "numeric", month: "short" })} – ${fd(data.to, { day: "numeric", month: "short" })}` : ""}</span></div>
    <div className={device === "desktop" && sel ? "grid grid-cols-[1fr_440px] items-start gap-3" : ""}>
      {data?.capped && <p role="status" className={`rounded-2xl px-3 py-2 text-xs ${TONE.warn}`}>تعرض اللوحة أحدث {data.capped.toLocaleString("en-US")} زيارة في هذه الفترة فقط. اختر فترة أقصر أو مندوبًا واحدًا لرؤية البقية.</p>}
      <div className="min-w-0">{view === "day" ? dayView : !data ? <div className="space-y-2">{[0, 1, 2, 3].map(i => <div key={i} className="es-shimmer h-20 rounded-[20px]" />)}</div> : data.visits.length ? <div className="space-y-2">{data.visits.map(row)}</div> : <div className="es-card"><Empty title="لا توجد زيارات مطابقة" /></div>}</div>
      {device === "desktop" && sel && <aside className="sticky top-3 max-h-[calc(100vh-24px)] overflow-auto rounded-[24px]"><VisitPanel id={sel} canDelete={owner} onClose={() => setSel(null)} onOpen={setSel} onChanged={() => void load()} /></aside>}
    </div>
  </div>;

  /* ───── insights ───── */
  const s = data?.summary;
  const insights = !s ? <div className="es-shimmer h-64 rounded-[24px]" /> : <div className="space-y-3">
    <div className={`${card} flex flex-wrap items-center gap-2 !p-2.5`}><div className="flex max-w-full overflow-x-auto rounded-xl bg-[var(--surface-2)] p-1">{PERIODS.filter(p => p[0] !== "custom").map(([k2, l]) => <button key={k2} type="button" aria-pressed={period === k2} onClick={() => setPeriod(k2)} className={seg(period === k2)}>{l}</button>)}</div><select value={repId} onChange={e => setRepId(e.target.value)} className={field}><option value="">كل المناديب</option>{reps.map(r => <option key={r.id} value={r.id}>{r.name}</option>)}</select></div>
    {kpis}
    <div className="grid gap-3 xl:grid-cols-2">
      <div className={card}><h3 className="es-card-title mb-3">جودة الزيارات</h3>
        {(() => { const t = s.bands.excellent + s.bands.good + s.bands.weak || 1; return <><div className="flex h-5 overflow-hidden rounded-full">{(["excellent", "good", "weak"] as const).map(b => <div key={b} className={BAND[b].bar} style={{ width: `${s.bands[b] / t * 100}%`, transition: "width .8s" }} />)}</div>
          <div className="mt-3 grid grid-cols-3 gap-2">{(["excellent", "good", "weak"] as const).map(b => <button key={b} onClick={() => { setF({ ...f, band: b }); setTab("visits"); }} className="rounded-2xl bg-[var(--surface-2)] p-3 text-center hover:bg-[var(--surface-3)]"><div className={`text-[24px] font-light tabular-nums ${BAND[b].text}`}>{s.bands[b]}</div><div className="text-[11px] text-[var(--muted)]">{BAND[b].label}</div></button>)}</div></>; })()}
        <div className="mt-3 rounded-2xl bg-[var(--surface-2)] p-3 text-[11px] leading-5 text-[var(--muted)]">الجودة من 100: <b className="font-medium text-[var(--ink-soft)]">الموقع</b> 25 (دقة GPS، ليس تسجيلًا جماعيًا، قريب من العيادة) · <b className="font-medium text-[var(--ink-soft)]">المحتوى</b> 45 (منتجات 18، ملاحظات 12، عرض بروشور 15) · <b className="font-medium text-[var(--ink-soft)]">النتيجة</b> 15 (عينات/طلبات، متابعة) · <b className="font-medium text-[var(--ink-soft)]">الخطة</b> 15.</div>
      </div>
      <div className={card}><h3 className="es-card-title mb-3">الزيارات يومًا بيوم</h3>
        {s.days.length ? (() => { const m = Math.max(1, ...s.days.map(d => d.visits)); return <div className="flex h-44 items-end gap-1.5">{s.days.slice(-31).map(d => <div key={d.day} className="group flex flex-1 flex-col items-center justify-end gap-1" title={`${d.day}: ${d.visits} زيارة · جودة ${d.avgQuality}`}><span className="text-[10px] font-medium tabular-nums text-[var(--ink)] opacity-0 transition group-hover:opacity-100">{d.visits}</span><div className={`w-full ${d.avgQuality >= 75 ? "es-bar es-bar-on" : d.avgQuality >= 50 ? "es-bar" : "es-bar !bg-[color-mix(in_oklab,var(--danger)_45%,transparent)]"}`} style={{ height: `${d.visits / m * 100}%`, minHeight: 4, transition: "height .7s" }} /><span className="text-[9px] text-[var(--muted)]">{fd(d.day, { day: "numeric" })}</span></div>)}</div>; })() : <div className="text-sm text-[var(--muted)]">لا توجد بيانات</div>}
        <div className="mt-2 text-[10px] text-[var(--muted)]">لون العمود = متوسط جودة اليوم</div>
      </div>
    </div>
    <div className={`${card} overflow-hidden !p-0`}><div className="flex flex-wrap items-center justify-between gap-1 p-5 pb-3"><h3 className="es-card-title">ترتيب المناديب</h3><span className="text-[11.5px] text-[var(--muted)]">حسب الجودة</span></div>
      <div className="overflow-x-auto"><table className="w-full min-w-[720px] text-sm"><thead className="bg-[var(--surface-2)] text-xs font-medium text-[var(--muted)]"><tr><th className="p-3 text-right">#</th><th className="p-3 text-right">المندوب</th><th className="p-3">الجودة</th><th className="p-3">زيارات</th><th className="p-3">أطباء</th><th className="p-3">التزام بالخطة</th><th className="p-3">اهتمام بالمنتجات</th><th className="p-3">عرض بروشور</th><th className="p-3">تنبيهات</th></tr></thead>
        <tbody>{s.reps.map((r, i) => { const a = data!.adherence.find(x => x.rep_id === r.rep_id); return <tr key={r.rep_id} onClick={() => { setRepId(r.rep_id); setTab("visits"); setView("list"); }} className="cursor-pointer border-t border-[var(--border)] text-center hover:bg-[var(--surface-2)]">
          <td className="p-3 text-right"><span className={`grid h-7 w-7 place-items-center rounded-[9px] text-xs font-semibold tabular-nums ${i < 3 ? "bg-[var(--accent)] text-[var(--accent-ink)]" : "bg-[var(--surface-2)] text-[var(--ink-soft)]"}`}>{i + 1}</span></td><td className="p-3 text-right font-medium text-[var(--ink)]">{r.rep_name}</td><td className="p-3"><div className="flex justify-center"><Ring value={r.avgQuality} size={38} stroke={4} /></div></td><td className="p-3 tabular-nums">{r.visits}</td><td className="p-3">{r.doctors}</td>
          <td className="p-3">{a?.planned ? <span className={`font-medium tabular-nums ${a.done / a.planned >= .8 ? "text-[var(--accent-text)]" : a.done / a.planned >= .5 ? "text-[var(--warn)]" : "text-[var(--danger)]"}`}>{Math.round(a.done / a.planned * 100)}% <span className="text-[10px] font-normal text-[var(--muted)]">({a.done}/{a.planned})</span></span> : "—"}</td>
          <td className="p-3">{r.positivePct}%</td><td className="p-3">{r.detailMin} د</td><td className={`p-3 font-medium tabular-nums ${r.redFlags ? "text-[var(--danger)]" : "text-[var(--muted)]"}`}>{r.redFlags || "—"}</td></tr>; })}</tbody></table></div></div>
    <ClinicCoverage period={period} from={from} to={to} repId={repId} />
    <div className="grid gap-3 xl:grid-cols-[1.4fr_1fr]">
      <div className={card}><div className="mb-3 flex flex-wrap items-center justify-between gap-2"><h3 className="es-card-title">المنتجات في الميدان</h3><div className="flex gap-3 text-[11px] text-[var(--muted)]"><span className="flex items-center gap-1"><i className="h-2 w-2 rounded-full bg-[var(--accent-strong)]" />مهتم</span><span className="flex items-center gap-1"><i className="h-2 w-2 rounded-full bg-[var(--surface-3)]" />محايد</span><span className="flex items-center gap-1"><i className="h-2 w-2 rounded-full bg-[var(--danger)]" />غير مهتم</span></div></div>
        {s.products.length ? <div className="space-y-2.5">{s.products.map(p => <button key={p.product_id} onClick={() => { setF({ ...f, productId: p.product_id }); setTab("visits"); }} className="block w-full text-right"><div className="mb-1.5 flex flex-wrap justify-between gap-x-2 text-sm"><b className="font-medium text-[var(--ink)]" dir="auto">{p.name}</b><span className="text-xs text-[var(--muted)]">{p.total} عرض · {p.reps} مندوب · <b className="font-medium text-[var(--accent-text)]">{p.positivePct}% مهتم</b></span></div><div className="flex h-2.5 overflow-hidden rounded-full bg-[var(--surface-3)]"><div className="bg-[var(--accent-strong)]" style={{ width: `${p.interested / p.total * 100}%` }} /><div className="bg-[var(--bar)]" style={{ width: `${p.neutral / p.total * 100}%` }} /><div className="bg-[var(--danger)]" style={{ width: `${p.other / p.total * 100}%` }} /></div></button>)}</div> : <div className="text-sm text-[var(--muted)]">لم تُعرض منتجات في هذه الفترة</div>}</div>
      <div className={card}><h3 className="es-card-title mb-3">الزيارات حسب تصنيف الطبيب</h3><Bars data={Object.entries(s.classes).sort().map(([c, n]) => ({ key: c, label: `تصنيف ${c}`, value: n, tone: c === "A" ? "bg-[var(--accent-strong)]" : c === "B" ? "bg-[var(--accent)] opacity-60" : "bg-[var(--bar)]" }))} />
        <div className="mt-4 rounded-2xl bg-[var(--surface-2)] p-3 text-xs"><div className="mb-2 font-medium text-[var(--ink)]">التنبيهات</div><div className="grid grid-cols-2 gap-1.5"><button onClick={() => { setF({ ...f, flag: "burst" }); setTab("visits"); }} className="rounded-xl bg-[var(--surface)] p-2.5 text-right text-[var(--ink-soft)] hover:bg-[var(--surface-3)]"><b className="font-medium tabular-nums text-[var(--danger)]">{s.kpi.bursts}</b> تسجيل جماعي</button><button onClick={() => { setF({ ...f, flag: "far" }); setTab("visits"); }} className="rounded-xl bg-[var(--surface)] p-2.5 text-right text-[var(--ink-soft)] hover:bg-[var(--surface-3)]"><b className="font-medium tabular-nums text-[var(--danger)]">{s.kpi.far}</b> بعيد عن العيادة</button></div></div></div>
    </div>
  </div>;

  /* ───── reports ───── */
  const runReport = async (kind: "pdf" | "xlsx" | "save" | "weekly" | "daily") => {
    if (kind !== "daily" && rp === "custom" && (!rf || !rt)) { toast("حدد بداية ونهاية الفترة", "error"); return; }
    if (kind === "xlsx") { window.location.href = `/api/admin/visits/report?${rQs()}`; return; }
    setRBusy(kind);
    try {
      if (kind === "pdf") {
        // the server renders a real PDF (one rep on one day → the rep's day report; otherwise the period summary)
        const r = await fetch(`/api/admin/visits/pdf?${rQs()}`, { cache: "no-store" });
        if (!r.ok) { const j = await r.json().catch(() => null); toast(j?.error || "تعذّر إنشاء ملف PDF", "error"); return; }
        const name = decodeURIComponent((r.headers.get("content-disposition") || "").split("filename*=UTF-8''")[1] || "") || "تقرير الزيارات.pdf";
        const url = URL.createObjectURL(await r.blob());
        const a = document.createElement("a"); a.href = url; a.download = name; document.body.appendChild(a); a.click(); a.remove();
        setTimeout(() => URL.revokeObjectURL(url), 30_000);
        return;
      }
      const r = kind === "save" ? await fetch(`/api/admin/visits/report?${rQs()}`, { method: "POST" })
        : await fetch(kind === "weekly" ? "/api/admin/visits/weekly-report" : "/api/admin/visits/daily-report", { method: "POST" });
      const j = await r.json().catch(() => null);
      if (!r.ok) { toast(j?.error || "فشل", "error"); return; }
      if (kind === "daily") { toast(j?.files?.length ? `حُفظت ${j.files.length} ${j.files.length === 1 ? "تقرير" : "تقارير"} في «التقارير اليومية»` : "لا توجد تقارير لهذا اليوم", "success"); return; }
      toast("حُفظ التقرير في المكتبة", "success"); void loadSaved();
    } finally { setRBusy(""); }
  };
  const oneDay = !!rRep && (rp === "today" || rp === "yesterday" || (rp === "custom" && !!rf && rf === rt));
  const reportsTab = <div className="grid gap-3 xl:grid-cols-[1.3fr_1fr]">
    <div className={`${card} space-y-4`}>
      <div><h3 className="es-card-title">إنشاء تقرير زيارات</h3><div className="es-card-sub mt-0.5">ملخص، جودة، التزام بالخطة، المنتجات وردود الفعل، والتنبيهات — لكل الفريق أو لمندوب</div></div>
      <div><div className="mb-1.5 text-[12.5px] font-medium text-[var(--ink-soft)]">الفترة</div><div className="flex flex-wrap gap-1.5">{PERIODS.map(([k2, l]) => <button key={k2} type="button" aria-pressed={rp === k2} onClick={() => setRp(k2)} className="es-tabpill !h-9 !bg-[var(--surface-2)] aria-pressed:!bg-[var(--accent)] aria-pressed:!text-[var(--accent-ink)]">{l}</button>)}</div>
        {rp === "custom" && <div className="mt-2 flex items-center gap-2"><input type="date" value={rf} onChange={e => setRf(e.target.value)} className={field} /><span className="text-xs text-[var(--muted)]">إلى</span><input type="date" value={rt} onChange={e => setRt(e.target.value)} className={field} /></div>}</div>
      <div><div className="mb-1.5 text-[12.5px] font-medium text-[var(--ink-soft)]">المندوب</div><select value={rRep} onChange={e => setRRep(e.target.value)} className={`${field} !w-full`}><option value="">كل الفريق</option>{reps.map(r => <option key={r.id} value={r.id}>{r.name}</option>)}</select></div>
      <div className={`grid gap-2 ${owner ? "sm:grid-cols-3" : "sm:grid-cols-2"}`}>
        {owner && <button type="button" disabled={!!rBusy} onClick={() => void runReport("pdf")} className={`${tile} disabled:opacity-50`}><span className="es-iconbtn es-iconbtn-sm !bg-[var(--surface)]"><Icon name="file" size={17} /></span><div className="mt-2 font-medium text-[var(--ink)]">{rBusy === "pdf" ? "جارٍ إنشاء الملف…" : "تقرير PDF"}</div><div className="text-[11px] text-[var(--muted)]">{oneDay ? "تقرير يوم المندوب: كل زيارة بتفاصيلها" : "ملف PDF بهوية الشركة · للطباعة أو الإرسال"}</div></button>}
        <button type="button" onClick={() => void runReport("xlsx")} className={tile}><span className="es-iconbtn es-iconbtn-sm !bg-[var(--surface)]"><Icon name="reports" size={17} /></span><div className="mt-2 font-medium text-[var(--ink)]">Excel تفصيلي</div><div className="text-[11px] text-[var(--muted)]">5 شيتات: ملخص · مناديب · زيارات · منتجات · تنبيهات</div></button>
        <button type="button" disabled={!!rBusy} onClick={() => void runReport("save")} className={`${tile} disabled:opacity-50`}><span className="es-iconbtn es-iconbtn-sm !bg-[var(--surface)]"><Icon name="library" size={17} /></span><div className="mt-2 font-medium text-[var(--ink)]">{rBusy === "save" ? "جارٍ الحفظ…" : "حفظ في المكتبة"}</div><div className="text-[11px] text-[var(--muted)]">يُحفظ في «تقارير الزيارات» ويمكنك مشاركته</div></button>
      </div>
    </div>
    <div className="space-y-3">
      {owner && <div className={card}><div className="flex items-center justify-between gap-2"><h3 className="es-card-title">تقارير الأيام التلقائية</h3><a href={`/library?folder=${encodeURIComponent("التقارير اليومية")}`} className="text-xs font-medium text-[var(--accent-text)]">«التقارير اليومية»</a></div>
        <div className="mt-1 text-sm leading-6 text-[var(--ink-soft)]">كل يوم الساعة 11:45 مساءً يُنشأ ملف PDF لكل مندوب بزيارات يومه، ويُحفظ في المكتبة، ويصلك إشعار واحد بأسمائهم.</div>
        <button type="button" disabled={!!rBusy} onClick={() => void runReport("daily")} className="es-btn-soft mt-4 disabled:opacity-50">{rBusy === "daily" ? "جارٍ الإنشاء…" : "إنشاء تقارير اليوم الآن"}</button></div>}
      <div className={`${card} es-hero`}><h3 className="es-card-title">التقرير الأسبوعي التلقائي</h3><div className="mt-1 text-sm leading-6 text-[var(--ink-soft)]">كل خميس الساعة 6 مساءً يُنشأ تقرير الأسبوع للفريق كله، ويُحفظ في المكتبة، ويصلك إشعار بملخصه.</div><button type="button" disabled={!!rBusy} onClick={() => void runReport("weekly")} className="es-btn-soft mt-4 disabled:opacity-50">{rBusy === "weekly" ? "جارٍ الإنشاء…" : "إنشاء تقرير هذا الأسبوع الآن"}</button></div>
      <div className={card}><div className="mb-3 flex items-center justify-between"><h3 className="es-card-title">آخر التقارير المحفوظة</h3><a href="/library" className="text-xs font-medium text-[var(--accent-text)]">المكتبة</a></div>
        {saved.length ? <div className="space-y-1.5">{saved.map(x => <div key={x.id} className="flex items-center gap-2 rounded-xl bg-[var(--surface-2)] px-3 py-1.5 text-xs"><span className={`rounded-md px-1.5 text-[10px] font-semibold ${TONE.ok}`}>XLS</span><span className="min-w-0 flex-1 truncate font-medium text-[var(--ink)]" dir="auto">{x.name.replace(/\.xlsx$/, "")}</span><a href={`/api/library/file/lib/${x.id}?dl=1`} aria-label="تنزيل" className="es-iconbtn es-iconbtn-sm !h-8 !w-8 !bg-[var(--surface)]"><Icon name="download" size={15} /></a></div>)}</div> : <div className="text-xs text-[var(--muted)]">لا توجد تقارير محفوظة بعد</div>}</div>
    </div>
  </div>;

  return <div className="space-y-3 pb-20 lg:pb-0">
    <div className="flex flex-wrap items-center gap-2">
      <nav aria-label="الزيارات" className="es-tabs min-w-0">{([["today", "اليوم"], ["visits", "سجل الزيارات"], ["insights", "التحليلات"], ["match", "المطابقة"], ["reports", "تقارير الزيارات"]] as Array<[Tab, string]>).map(([k2, l]) => <button key={k2} type="button" aria-pressed={tab === k2} onClick={() => { setTab(k2); setUrlParam("tab", k2); if (k2 !== "visits") setSel(null); }} className="es-tabpill">{l}{k2 === "today" && board?.summary.redFlags ? <span className="rounded-full bg-[var(--danger)] px-1.5 text-[10px] font-semibold text-[var(--surface)]">{board.summary.redFlags}</span> : null}</button>)}</nav>
      <div className="mr-auto flex items-center gap-2"><ReportLink href="/admin/reports?view=reps" label="تقارير المناديب" /><button type="button" onClick={() => { void loadToday(); void load(); }} className="es-iconbtn es-iconbtn-sm !bg-[var(--surface)] max-sm:hidden" aria-label="تحديث" title="تحديث"><Icon name="repeat" size={16} /></button></div>
    </div>
    {tab === "today" && today}
    {tab === "visits" && visitsTab}
    {tab === "insights" && insights}
    {tab === "match" && <ReconcileTab reps={reps} />}
    {tab === "reports" && reportsTab}
    {sel && (device !== "desktop" || tab !== "visits") && <div className="fixed inset-0 z-50 flex items-end justify-center bg-[color-mix(in_oklab,var(--ink)_40%,transparent)] backdrop-blur-[2px] sm:items-center sm:p-4" onClick={() => setSel(null)}><div onClick={e => e.stopPropagation()} className="max-h-[94vh] w-full overflow-auto rounded-t-[24px] bg-[var(--surface)] sm:max-w-xl sm:rounded-[24px]"><VisitPanel id={sel} canDelete={owner} onClose={() => setSel(null)} onOpen={setSel} onChanged={() => { void load(); void loadToday(); }} /></div></div>}
  </div>;
}
