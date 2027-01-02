"use client";
import { setUrlParam } from "@/lib/url-state";
import { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { createPortal } from "react-dom";
import { useToast } from "@/components/Toast";
import DoctorRequestsClient from "../admin/requests/DoctorRequestsClient";
import FocusTab from "./FocusTab";
import MergeTab from "./MergeTab";
import ImportTab from "./ImportTab";
import { SmartTiles, SmartCard, PlanWeekCard, TeamCoverage, ClinicMini, last6 } from "./SmartDoctors";
import { nextWorkDay, parseSmart, priority, type Prio, type Tag } from "@/lib/doctor-priority";
import type { HubDoctor } from "@/lib/doctors-hub";
import type { ClinicBalance } from "@/lib/clinic-balances";
import type { Account } from "@/lib/clinic-account";
import { addDays, sar, riyadhToday, L, riyadhNow } from "@/lib/fmt";
import { visitStatusLabel } from "@/lib/visit-workflow";
import { FIELD, TONE, Pill, Empty, Head, ClassMark } from "@/components/ui";
import { Icon } from "@/components/Icon";
import { DoctorStagesBlock } from "@/components/ProductStages";
import { DoctorCompetitorsBlock } from "@/components/DoctorCompetitors";

type Opt = { id: string; name: string };
type Tab = "doctors" | "focus" | "clinics" | "insights" | "requests" | "merge" | "import";
/** One filter for the list: a priority tag (the tiles, «في الخطة») or a personal list (favourites, paused this month). */
type Pick = Tag | "favorites" | "paused" | "";
const TAGS: Tag[] = ["a_late", "late", "followup", "hot", "reorder", "never", "planned"];
type Form = { name: string; clinic_name: string; city: string; specialty: string; classification: string; phone: string; email: string };
const EMPTY: Form = { name: "", clinic_name: "", city: "", specialty: "", classification: "", phone: "", email: "" };
const FAV = "elite_doctor_favorites";
const VIEWS = "elite_doctor_views";
// Views saved before the single filter carry `tag`/`seg`; they still open with their tag or list.
type SavedView = { name: string; q: string; city: string; cls: string; pick?: Pick; tag?: Tag | ""; seg?: string };
const viewPick = (v: SavedView): Pick => v.pick ?? (v.tag || (v.seg === "favorites" || v.seg === "paused" || v.seg === "planned" ? v.seg : ""));
const today = () => riyadhToday();
const fmtD = (s: string | null) => s ? new Intl.DateTimeFormat(L, { day: "numeric", month: "short", timeZone: "Asia/Riyadh" }).format(new Date(s.length === 10 ? `${s}T12:00:00Z` : s)) : "—";

/** Tells the header badge and the bell to recount right away (instead of on their 1–5 minute timers). */
/** Compact select / input in the toolbar. */
const fieldSm = `${FIELD} !h-10 !w-auto !rounded-xl !px-2.5`;
const seg = (on: boolean) => `es-tabpill shrink-0 !h-11 !px-3.5 !text-[13px] ${on ? "" : "!bg-[var(--surface-2)]"}`;
const alertsChanged = () => window.dispatchEvent(new Event("es:alerts-changed"));

type Health = "never" | "overdue" | "soon" | "ok";
function health(d: HubDoctor): Health {
  if (d.days_since === null) return "never";
  if (d.gap_days && d.days_since > d.gap_days) return "overdue";
  if (d.gap_days && d.days_since > d.gap_days * 0.75) return "soon";
  return "ok";
}
const H: Record<Health, { label: string; dot: string; pill: string }> = {
  never: { label: "لم تتم زيارته", dot: "bg-[var(--surface-3)]", pill: TONE.mute },
  overdue: { label: "متأخر", dot: "bg-[var(--danger)]", pill: TONE.bad },
  soon: { label: "اقترب موعده", dot: "bg-[var(--warn)]", pill: TONE.warn },
  ok: { label: "في الموعد", dot: "bg-[var(--accent-strong)]", pill: TONE.ok },
};
const interestPct = (d: HubDoctor) => d.presented ? Math.round((d.interested / d.presented) * 100) : null;
const clsOf = (d: HubDoctor) => (d.classification || "").toUpperCase();

function useMode() {
  const [m, setM] = useState<"phone" | "tablet" | "desktop">("desktop");
  useEffect(() => { const f = () => setM(window.innerWidth < 768 ? "phone" : window.innerWidth < 1200 ? "tablet" : "desktop"); f(); window.addEventListener("resize", f); return () => window.removeEventListener("resize", f); }, []);
  return m;
}

/** `accounts`: show the clinics' Daftra accounts and balances (reps and the owner; never the sales manager). `initialIds`: only these doctors (a notification's list).
 *  `initialRepId`: an admin opens one rep's doctors (the rep profile's «عرض الكل»). */
export default function DoctorsHub({ isAdmin, canLink = false, accounts, reps, initialQ = "", initialTab = "doctors", initialTag = "", initialIds = [], initialRepId = "" }: { isAdmin: boolean; canLink?: boolean; accounts: boolean; reps: Opt[]; initialQ?: string; initialTab?: Tab; initialTag?: string; initialIds?: string[]; initialRepId?: string }) {
  const toast = useToast();
  const mode = useMode();
  const [tab, setTab] = useState<Tab>(initialTab);
  const [rows, setRows] = useState<HubDoctor[] | null>(null);
  const [days, setDays] = useState(90);
  const [repId, setRepId] = useState(initialRepId);
  const [reload, setReload] = useState(0);
  const [q, setQ] = useState(initialQ);
  const [city, setCity] = useState(""); const [cls, setCls] = useState(""); const [clinic, setClinic] = useState("");
  const [sort, setSort] = useState<{ k: string; dir: 1 | -1 }>({ k: "priority", dir: 1 });
  const [fav, setFav] = useState<string[]>([]);
  const [view, setView] = useState<"table" | "cards">("cards");
  const [sel, setSel] = useState<HubDoctor | null>(null);
  const [checked, setChecked] = useState<string[]>([]);
  const [form, setForm] = useState<{ doc: HubDoctor | null; f: Form } | null>(null);
  const [pending, setPending] = useState(0);
  const [showF, setShowF] = useState(false);
  const [bal, setBal] = useState<ClinicBalance[] | null>(accounts ? null : []);
  const [openClinic, setOpenClinic] = useState<ClinicGroup | null>(null);
  const [pick, setPick] = useState<Pick>(TAGS.includes(initialTag as Tag) ? initialTag as Tag : "");
  const [only, setOnly] = useState<string[]>(initialIds);
  const [views, setViews] = useState<SavedView[]>([]);
  const [naming, setNaming] = useState<string | null>(null);
  const [added, setAdded] = useState<string[]>([]);
  useEffect(() => { try { setViews(JSON.parse(localStorage.getItem(VIEWS) || "[]")); } catch { /* */ } }, []);
  const saveViews = (v: SavedView[]) => { setViews(v); try { localStorage.setItem(VIEWS, JSON.stringify(v)); } catch { /* */ } };
  useEffect(() => { if (bal || !accounts) return; fetch("/api/clinics/balances").then(r => r.ok ? r.json() : null).then(j => setBal(j?.clinics || [])).catch(() => setBal([])); }, [bal, accounts]);

  useEffect(() => { try { setFav(JSON.parse(localStorage.getItem(FAV) || "[]")); } catch { /* */ } }, []);
  useEffect(() => {
    let alive = true; setRows(null);
    const qs = new URLSearchParams({ days: String(days) }); if (isAdmin && repId) qs.set("repId", repId);
    fetch(`/api/doctors/hub?${qs}`).then(r => r.ok ? r.json() : Promise.reject()).then(j => alive && setRows(j.doctors)).catch(() => { if (alive) { setRows([]); toast("تعذر تحميل الأطباء", "error"); } });
    return () => { alive = false; };
  }, [days, repId, isAdmin, reload, toast]);
  useEffect(() => { fetch("/api/doctor-requests", { cache: "no-store" }).then(r => r.ok ? r.json() : null).then(j => j && setPending((j.requests || []).filter((x: { status: string }) => x.status === "pending").length)).catch(() => {}); }, [reload, tab]);
  const toggleFav = (id: string) => setFav(f => { const n = f.includes(id) ? f.filter(x => x !== id) : [...f, id]; try { localStorage.setItem(FAV, JSON.stringify(n)); } catch { /* */ } return n; });

  const all = useMemo(() => rows || [], [rows]);
  const cities = useMemo(() => [...new Set(all.map(d => d.city).filter(Boolean) as string[])].sort(), [all]);
  const clinics = useMemo(() => [...new Set(all.map(d => d.clinic_name).filter(Boolean) as string[])].sort(), [all]);
  const todayStr = today();
  const months = useMemo(() => last6(todayStr), [todayStr]);
  const balOf = useMemo(() => {
    const byId = new Map((bal || []).map(b => [b.id, b])), byName = new Map((bal || []).map(b => [b.name.trim().toLowerCase(), b]));
    return (d: HubDoctor) => bal ? (d.clinic_id && byId.get(d.clinic_id)) || byName.get((d.clinic_name || "").trim().toLowerCase()) || null : undefined;
  }, [bal]);
  const prio = useMemo(() => new Map<string, Prio>(all.map(d => [d.id, priority(d, balOf(d), todayStr)])), [all, balOf, todayStr]);
  const smart = useMemo(() => parseSmart(q, cities), [q, cities]);
  const tileCounts = useMemo(() => { const c: Record<string, number> = {}; for (const d of all) if (!d.paused) for (const t of prio.get(d.id)?.tags || []) c[t] = (c[t] || 0) + 1; return c; }, [all, prio]);
  const counts = useMemo(() => ({ all: all.length, favorites: all.filter(d => fav.includes(d.id)).length, paused: all.filter(d => d.paused).length }), [all, fav]);
  const list = useMemo(() => {
    const t = smart.text.trim().toLowerCase(); const fc = smart.cls || cls, fcity = smart.city || city;
    const tags = [...smart.tags, ...(pick && pick !== "favorites" && pick !== "paused" ? [pick] : [])];
    const xs = all.filter(d => (!only.length || only.includes(d.id)) && (!t || `${d.name} ${d.clinic_name} ${(d.clinics ?? []).map(c => c.name).join(" ")} ${d.city} ${d.specialty} ${d.phone} ${d.email || ""}`.toLowerCase().includes(t)) && (!fcity || d.city === fcity) && (!fc || clsOf(d) === fc) && (!clinic || d.clinic_name === clinic)
      && (!tags.length || (!d.paused && tags.every(x => prio.get(d.id)?.tags.includes(x))))
      && (pick !== "favorites" || fav.includes(d.id)) && (pick !== "paused" || d.paused));
    const pri = (d: HubDoctor) => { const h = health(d); const c = clsOf(d) === "A" ? 0 : clsOf(d) === "B" ? 1 : 2; return (h === "overdue" ? 0 : h === "never" ? 1 : h === "soon" ? 2 : 3) * 10 + c; };
    const val = (d: HubDoctor): number | string => sort.k === "priority" ? -(prio.get(d.id)?.score ?? 0) * 100000 + pri(d) * 100 - Math.min(d.days_since ?? 999, 999) / 10 : sort.k === "name" ? d.name : sort.k === "visits" ? d.visits : sort.k === "interest" ? (interestPct(d) ?? -1) : sort.k === "last" ? (d.days_since ?? 99999) : sort.k === "samples" ? d.samples : d.name;
    return [...xs].sort((a, b) => { const x = val(a), y = val(b); return (typeof x === "number" && typeof y === "number" ? x - y : String(x).localeCompare(String(y))) * sort.dir; });
  }, [all, only, smart, city, cls, clinic, pick, fav, sort, prio]);
  // cards: render a page at a time (174 cards = ~35,000px on a phone); more load as you scroll
  const PAGE = 24;
  const [limit, setLimit] = useState(PAGE);
  useEffect(() => { setLimit(PAGE); }, [q, only, city, cls, clinic, pick, sort]);
  const more = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    const el = more.current; if (!el || typeof IntersectionObserver === "undefined") return;
    const io = new IntersectionObserver(es => { if (es.some(e => e.isIntersecting)) setLimit(l => l + PAGE); }, { rootMargin: "600px 0px" });
    io.observe(el); return () => io.disconnect();
  }, [limit, list.length]);

  // the rep adds doctors to his own plan; the admin only reviews plans
  /** The owner puts the ticked doctors on «أطباء التركيز»; the interval is then set per doctor in that tab. */
  async function addToFocus(ids: string[]) {
    const r = await fetch("/api/focus", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ doctorIds: ids }) }).catch(() => null);
    const j = r ? await r.json().catch(() => null) : null;
    if (!r?.ok) { toast(j?.error || "تعذر الحفظ", "error"); return; }
    setChecked([]);
    toast(j.added ? `أُضيف ${j.added} إلى أطباء التركيز` : "موجودون في أطباء التركيز بالفعل", j.added ? "success" : "info");
  }
  async function addToPlan(ids: string[], date: string) {
    let ok = 0, req = 0, fail = 0;
    for (const id of ids) {
      const r = await fetch("/api/agenda/plan-items", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ date, doctorId: id }) });
      if (r.status === 202) req++; else if (r.ok) ok++; else fail++;
    }
    toast([ok && `${ok} أُضيفوا إلى الخطة`, req && `${req} أُرسلوا كطلب إلى المدير`, fail && `${fail} تعذرت إضافتهم`].filter(Boolean).join(" · ") || "تم", fail ? "error" : "success");
    setChecked([]); setReload(n => n + 1); alertsChanged();
  }
  const canPause = !isAdmin || !!repId;
  async function tomorrow(d: HubDoctor, day?: string) {
    const date = day || nextWorkDay(todayStr);
    const r = await fetch("/api/agenda/plan-items", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ date, doctorId: d.id }) });
    const j = await r.json().catch(() => null);
    if (!r.ok && r.status !== 202) { toast(j?.error || "تعذر الإضافة", "error"); return; }
    alertsChanged(); setAdded(a => [...a, d.id]); setRows(rs => rs && rs.map(x => x.id === d.id ? { ...x, in_plan_next: x.in_plan_next && x.in_plan_next < date ? x.in_plan_next : date } : x));
    toast(r.status === 202 ? "أُرسل كطلب إلى المدير لإضافته إلى خطتك" : `أُضيف إلى خطة ${new Intl.DateTimeFormat("ar-EG", { weekday: "long", timeZone: "UTC" }).format(new Date(`${date}T12:00:00Z`))}`, "success");
  }
  const monthName = new Intl.DateTimeFormat("ar-EG-u-nu-latn", { month: "long", timeZone: "Asia/Riyadh" }).format(new Date());
  async function setPaused(ids: string[], paused: boolean) {
    if (!canPause) { toast("اختر المندوب من الأعلى أولًا", "info"); return; }
    setRows(rs => rs && rs.map(d => ids.includes(d.id) ? { ...d, paused } : d)); // optimistic
    const r = await fetch("/api/doctors/pauses", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ doctorIds: ids, paused, repId: isAdmin ? repId : undefined }) });
    const j = await r.json().catch(() => null);
    if (!r.ok) { toast(j?.error || "تعذر الحفظ", "error"); setReload(n => n + 1); return; }
    alertsChanged();
    toast(paused ? `${ids.length === 1 ? "الطبيب" : `${ids.length} أطباء`} أُوقفوا لشهر ${monthName}` : `${ids.length === 1 ? "أُعيد الطبيب" : `${ids.length} أطباء أُعيدوا`} إلى المتابعة`, "success");
    setChecked([]);
  }
  async function saveForm() {
    if (!form) return;
    const { doc, f } = form;
    const r = await fetch(isAdmin ? (doc ? `/api/admin/doctors/${doc.id}` : "/api/admin/doctors") : "/api/doctor-requests", {
      method: isAdmin ? (doc ? "PATCH" : "POST") : "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify(isAdmin ? f : { kind: doc ? "update" : "create", doctor_id: doc?.id, payload: f }),
    });
    const j = await r.json().catch(() => null);
    if (!r.ok) { toast(typeof j?.error === "string" ? j.error : "تعذر الحفظ", "error"); return; }
    toast(isAdmin ? "تم الحفظ" : "أُرسل الطلب إلى المدير", "success"); setForm(null); setReload(n => n + 1);
  }
  const openForm = (doc: HubDoctor | null) => setForm({ doc, f: doc ? { name: doc.name, clinic_name: doc.clinic_name || "", city: doc.city || "", specialty: doc.specialty || "", classification: doc.classification || "", phone: doc.phone || "", email: doc.email || "" } : EMPTY });
  const exportUrl = (ids?: string[]) => { const qs = new URLSearchParams({ days: String(days) }); if (isAdmin && repId) qs.set("repId", repId); if (ids?.length) qs.set("ids", ids.join(",")); return `/api/doctors/hub/export?${qs}`; };
  const effView = mode === "desktop" ? view : "cards";
  // the table holds two card pages at a time: 278 rows at once made the page heavy, and the list keeps growing
  const shown = effView === "table" ? limit * 2 : limit;

  const LISTS: Array<[Pick, string, number]> = [["", "الكل", counts.all], ["favorites", "المفضلة", counts.favorites], ["planned", "في الخطة", tileCounts.planned ?? 0], ...(canPause ? [["paused", "موقوفون هذا الشهر", counts.paused] as [Pick, string, number]] : [])];
  const TABS: Array<[Tab, string]> = [["doctors", "الأطباء"], ["focus", "أطباء التركيز"], ["clinics", "العيادات"], ["insights", "الأداء والتحليل"], ["requests", isAdmin ? `طلبات التعديل${pending ? ` (${pending})` : ""}` : `طلباتي${pending ? ` (${pending})` : ""}`], ...(canLink ? [["merge", "مراجعة التكرارات"] as [Tab, string], ["import", "رفع ملف Excel"] as [Tab, string]] : [])];

  return (
    <div className="space-y-3 pb-20 lg:pb-0">
      {/* toolbar */}
      <div className={`es-card !p-3 space-y-3 ${mode === "phone" ? "" : "sticky top-0 z-20"}`}>
        <div className="flex flex-wrap items-center gap-2">
          <nav className="es-tabs -mx-1 max-w-full overflow-x-auto px-1">{TABS.map(([k, l]) => <button key={k} type="button" onClick={() => { setTab(k); setUrlParam("tab", k === "doctors" ? null : k); }} aria-pressed={tab === k} className={seg(tab === k)}>{l}</button>)}</nav>
          <div className="flex min-w-0 max-w-full flex-wrap items-center gap-2 mr-auto">
            {isAdmin && <select aria-label="المندوب" value={repId} onChange={e => setRepId(e.target.value)} className={fieldSm}><option value="">كل الفريق</option>{reps.map(r => <option key={r.id} value={r.id}>{r.name}</option>)}</select>}
            <select value={days} onChange={e => setDays(Number(e.target.value))} className={fieldSm} title="فترة الأرقام" aria-label="فترة الأرقام">{[30, 90, 180, 365].map(d => <option key={d} value={d}>آخر {d} يوم</option>)}</select>
            {isAdmin && <a href={exportUrl()} className="es-btn-soft !min-h-10 !rounded-xl !px-3.5 !text-sm"><Icon name="upload" size={16} />Excel</a>}
            <button onClick={() => openForm(null)} className="es-btn-accent !min-h-10 !rounded-xl !px-3.5 !text-sm whitespace-nowrap">+ طبيب</button>
          </div>
        </div>
        {(tab === "doctors" || tab === "clinics") && <>
          <div className="flex flex-wrap gap-2">
            <label className="relative min-w-[200px] flex-1"><span className="pointer-events-none absolute inset-y-0 right-3 grid place-items-center text-[var(--muted)]"><Icon name="search" size={16} /></span><input value={q} onChange={e => setQ(e.target.value)} placeholder={tab === "doctors" ? "مثال: A متأخر الخبر، أو اسم، عيادة، هاتف" : "اسم، عيادة، مدينة"} className={`${FIELD} !h-10 !rounded-xl !pr-9`} /></label>
            {mode !== "desktop" && <button onClick={() => setShowF(x => !x)} aria-pressed={showF} className={`es-btn-soft !min-h-10 !rounded-xl !px-3.5 !text-sm ${city || cls || clinic ? "!bg-[var(--accent-soft)] !text-[var(--accent-text)]" : ""} !min-h-11`}><Icon name="filter" size={16} />فلاتر{city || cls || clinic ? " •" : ""}</button>}
            {(mode === "desktop" || showF) && <>
            <select aria-label="المدينة" value={city} onChange={e => setCity(e.target.value)} className={fieldSm}><option value="">كل المدن</option>{cities.map(c => <option key={c}>{c}</option>)}</select>
            <select aria-label="الفئة" value={cls} onChange={e => setCls(e.target.value)} className={fieldSm}><option value="">كل الفئات</option>{["A", "B", "C"].map(c => <option key={c} value={c}>فئة {c}</option>)}</select>
            {tab === "doctors" && <select aria-label="العيادة" value={clinic} onChange={e => setClinic(e.target.value)} className={`${fieldSm} max-w-[12rem]`}><option value="">كل العيادات</option>{clinics.map(c => <option key={c}>{c}</option>)}</select>}
            {tab === "doctors" && <select aria-label="الترتيب" value={`${sort.k}:${sort.dir}`} onChange={e => { const [k, d] = e.target.value.split(":"); setSort({ k, dir: Number(d) as 1 | -1 }); }} className={fieldSm}>
              <option value="priority:1">الأولوية (المتأخر الأول)</option><option value="last:-1">الأطول دون زيارة</option><option value="visits:-1">الأكثر زيارة</option><option value="interest:-1">الأكثر اهتماماً</option><option value="samples:-1">الأكثر عينات</option><option value="name:1">الاسم</option></select>}
            </>}
            {tab === "doctors" && mode === "desktop" && <div className="es-tabs">{([["table", "filter", "جدول"], ["cards", "doctors", "بطاقات"]] as const).map(([v, ic, l]) => <button key={v} type="button" onClick={() => setView(v)} aria-pressed={view === v} aria-label={l} title={l} className={`${seg(view === v)} !w-10 !px-0`}><Icon name={ic} size={16} /></button>)}</div>}
          </div>
          {tab === "doctors" && (smart.cls || smart.city || smart.tags.length > 0) && <div className="text-[11px] font-semibold text-[var(--accent-text)]">تم التعرف على: {[smart.cls && `فئة ${smart.cls}`, ...smart.tags.map(x => ({ late: "متأخرون", a_late: "A متأخرون", followup: "متابعات", hot: "مهتمون لم يشتروا", reorder: "موعد طلب", never: "لم تتم زيارتهم", planned: "في الخطة" })[x]), smart.city, smart.text && `«${smart.text}»`].filter(Boolean).join(" · ")}</div>}
          {tab === "doctors" && <div className="-mx-1 flex items-center gap-1.5 overflow-x-auto px-1">
            {only.length > 0 && <span className={`inline-flex shrink-0 items-center rounded-full text-xs font-medium ${TONE.warn}`}><span className="inline-flex items-center gap-1 py-1.5 pr-3 pl-1"><Icon name="bell" size={13} />أطباء الإشعار <span className="opacity-70">{only.length}</span></span><button type="button" aria-label="عرض كل الأطباء" onClick={() => setOnly([])} className="px-2 py-1.5 opacity-60 hover:opacity-100"><Icon name="x" size={12} /></button></span>}
            {LISTS.map(([k, l, n]) => <button key={k || "all"} type="button" onClick={() => setPick(k)} aria-pressed={pick === k} className={`shrink-0 rounded-full px-3 py-1.5 text-xs font-medium transition ${pick === k ? "bg-[var(--accent)] text-[var(--accent-ink)]" : "bg-[var(--surface-2)] text-[var(--ink-soft)] hover:bg-[var(--surface-3)]"}`}>{k === "favorites" && <Icon name="star" size={13} className="-mt-0.5 ml-1 inline" />}{l} <span className="opacity-70">{rows ? n : "…"}</span></button>)}
            {views.map(v => <span key={v.name} className={`inline-flex shrink-0 items-center rounded-full text-xs font-medium ${TONE.warn}`}><button type="button" onClick={() => { setQ(v.q); setCity(v.city); setCls(v.cls); setPick(viewPick(v)); }} className="inline-flex items-center gap-1 py-1.5 pr-3 pl-1"><Icon name="star" size={13} />{v.name}</button><button type="button" aria-label={`حذف ${v.name}`} onClick={() => saveViews(views.filter(x => x.name !== v.name))} className="px-2 py-1.5 opacity-60 hover:opacity-100"><Icon name="x" size={12} /></button></span>)}
            {naming === null ? <button type="button" onClick={() => setNaming("")} className="shrink-0 rounded-full px-3 py-1.5 text-xs font-medium text-[var(--muted)] hover:text-[var(--ink)]">+ حفظ هذا العرض</button>
              : <form onSubmit={e => { e.preventDefault(); const n = (naming || "").trim(); if (!n) return; saveViews([...views.filter(x => x.name !== n), { name: n.slice(0, 30), q, city, cls, pick }]); setNaming(null); toast("تم حفظ العرض", "success"); }} className="flex shrink-0 items-center gap-1">
                <input autoFocus value={naming} onChange={e => setNaming(e.target.value)} placeholder="اسم العرض" className={`${FIELD} !h-8 !w-32 !rounded-full !px-3 !text-xs`} /><button className="h-8 rounded-full bg-[var(--accent)] px-3 text-xs font-semibold text-[var(--accent-ink)]">حفظ</button><button type="button" onClick={() => setNaming(null)} aria-label="إلغاء" className="es-iconbtn es-iconbtn-sm"><Icon name="x" size={14} /></button></form>}
          </div>}
        </>}
      </div>

      {!rows && tab !== "focus" && tab !== "requests" && tab !== "merge" && tab !== "import" && <div className="grid sm:grid-cols-2 xl:grid-cols-3 gap-3">{[0, 1, 2, 3, 4, 5].map(i => <div key={i} className="es-shimmer h-32 rounded-[24px]" />)}</div>}

      {rows && tab === "doctors" && <>
        {canPause && mode !== "phone" && riyadhNow().day <= 7 && !counts.paused && <div className="dz-in flex flex-wrap items-center gap-2 rounded-2xl bg-[var(--accent-soft)] px-4 py-3 text-sm text-[var(--ink-soft)]"><Icon name="calendar" size={18} className="text-[var(--accent-text)]" /><span className="flex-1"><b className="text-[var(--ink)]">بداية شهر {monthName}:</b> حدد الأطباء الذين لن تزورهم هذا الشهر وأوقفهم.</span></div>}
        {checked.length > 0 && <BulkBar n={checked.length} onPlan={isAdmin ? undefined : d => void addToPlan(checked, d)} exportHref={isAdmin ? exportUrl(checked) : undefined} onFocus={canLink ? () => void addToFocus(checked) : undefined} onClear={() => setChecked([])} onPause={canPause ? (p => void setPaused(checked, p)) : undefined} />}
        <SmartTiles counts={tileCounts} active={pick} onPick={setPick} loading={!bal} compact={mode === "tablet"} />
        {effView === "table" ? <Table list={list} rows={list.slice(0, shown)} onMore={() => setLimit(l => l + PAGE)} checked={checked} setChecked={setChecked} fav={fav} toggleFav={toggleFav} onOpen={setSel} sort={sort} setSort={setSort} />
          : <div className={mode === "desktop" ? "grid grid-cols-[minmax(0,1fr)_380px] items-start gap-4" : "space-y-3"}>
            <div className="min-w-0 space-y-3">
              {mode !== "desktop" && !isAdmin && <PlanWeekCard list={all} prio={prio} row={mode === "tablet"} />}
              {list.length > 0 && <div className="flex items-baseline gap-2 px-1"><h2 className="es-card-title">{sort.k === "priority" ? "الأولوية للزيارة" : "الأطباء"}</h2><Pill>{list.length} من {all.length}</Pill></div>}
              <div className={mode === "desktop" ? "grid items-start gap-3 min-[1360px]:grid-cols-2" : mode === "tablet" ? "grid items-start gap-3 grid-cols-2" : "space-y-3"}>{list.slice(0, limit).map((d, i) => <div key={d.id} className="es-card-in" style={{ animationDelay: `${Math.min(i, 8) * 35}ms` }}><SmartCard d={d} p={prio.get(d.id)!} b={balOf(d)} months={months} today={todayStr} fav={fav.includes(d.id)} toggleFav={() => toggleFav(d.id)}
                onOpen={() => setSel(d)} selected={mode === "desktop" && sel?.id === d.id} isAdmin={isAdmin} checked={checked.includes(d.id)} onCheck={() => setChecked(x => x.includes(d.id) ? x.filter(y => y !== d.id) : [...x, d.id])}
                onTomorrow={isAdmin ? undefined : day => void tomorrow(d, day)} added={added.includes(d.id)} onPause={canPause ? (p => void setPaused([d.id], p)) : undefined} onEdit={() => openForm(d)} monthName={monthName} compact={mode !== "desktop"} /></div>)}</div>
            </div>
            {mode === "desktop" && <aside className="sticky top-[9.5rem] space-y-3">
              {sel ? <QuickView key={sel.id} inline d={sel} isAdmin={isAdmin} accounts={accounts} onClose={() => setSel(null)} onPlan={isAdmin ? undefined : date => { void addToPlan([sel.id], date); }} onEdit={() => openForm(sel)} fav={fav.includes(sel.id)} toggleFav={() => toggleFav(sel.id)} sheet={false} onPause={canPause ? (p => { void setPaused([sel.id], p); setSel({ ...sel, paused: p }); }) : undefined} monthName={monthName} />
                : <div className="es-card text-center text-sm text-[var(--muted)]">اختر طبيبًا لعرض ملخصه</div>}
              {!isAdmin && <PlanWeekCard list={all} prio={prio} />}
              {isAdmin && !repId && <TeamCoverage rows={all} reps={reps} />}
            </aside>}
          </div>}
        {effView !== "table" && list.length > shown && <div ref={more} className="flex justify-center"><button type="button" onClick={() => setLimit(l => l + PAGE)} className="es-btn-soft">عرض المزيد ({list.length - shown} متبقٍ)</button></div>}
        {!list.length && <div className="es-card"><Empty title="لا يوجد أطباء مطابقون" /></div>}
      </>}
      {rows && tab === "clinics" && <Clinics rows={all.filter(d => (!city || d.city === city) && (!cls || d.classification === cls) && (!q.trim() || `${d.clinic_name} ${d.city}`.toLowerCase().includes(q.trim().toLowerCase())))} bal={bal} onOpen={setOpenClinic} />}
      {rows && tab === "insights" && <Insights rows={all} days={days} onPick={(t, c) => { setPick(t); setCls(c); setTab("doctors"); }} onOpen={setSel} />}
      {tab === "focus" && <FocusTab canEdit={canLink} isRep={!isAdmin} />}
      {tab === "import" && canLink && <ImportTab onChanged={() => { setReload(n => n + 1); setBal(null); }} />}
      {tab === "merge" && canLink && <MergeTab onChanged={() => { setReload(n => n + 1); setBal(null); }} />}
      {tab === "requests" && (isAdmin ? <div className="es-card !p-3"><DoctorRequestsClient /></div> : <MyRequests />)}

      {sel && !(mode === "desktop" && effView === "cards" && tab === "doctors") && <QuickView d={sel} isAdmin={isAdmin} accounts={accounts} onClose={() => setSel(null)} onPlan={isAdmin ? undefined : date => { void addToPlan([sel.id], date); setSel(null); }} onEdit={() => { openForm(sel); setSel(null); }} fav={fav.includes(sel.id)} toggleFav={() => toggleFav(sel.id)} sheet={mode === "phone"} onPause={canPause ? (p => { void setPaused([sel.id], p); setSel({ ...sel, paused: p }); }) : undefined} monthName={monthName} />}
      {openClinic && <ClinicPanel g={openClinic} canLink={canLink} accounts={accounts} sheet={mode === "phone"} onClose={() => setOpenClinic(null)}
        onDoctor={d => { setOpenClinic(null); setSel(d); }} onFilter={() => { setClinic(openClinic.name); setTab("doctors"); setPick(""); setOpenClinic(null); }} />}
      {form && <DoctorForm form={form} setForm={setForm} isAdmin={isAdmin} cities={cities} clinics={clinics} onSave={() => void saveForm()} />}
    </div>
  );
}

// ───────────── pieces ─────────────
const PausedPill = () => <span className="inline-flex items-center gap-1 rounded-full bg-[var(--ink)] px-2 py-0.5 text-[11px] font-medium text-[var(--surface)]" title="خارج حساب التغطية هذا الشهر">موقوف هذا الشهر</span>;
function HealthPill({ d }: { d: HubDoctor }) {
  const h = health(d); const m = H[h];
  return <span className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-medium ${m.pill}`}><span className={`h-1.5 w-1.5 rounded-full ${m.dot}`} />{m.label}{d.days_since !== null ? ` · ${d.days_since} يوم` : ""}</span>;
}

const Stat = ({ l, v, c = "" }: { l: string; v: string | number; c?: string }) => <div className="rounded-2xl bg-[var(--surface-2)] py-2.5"><div className={`es-num text-lg text-[var(--ink)] ${c}`}>{v}</div><div className="text-[10px] text-[var(--muted)]">{l}</div></div>;

/** `rows` is the part on screen (it grows as the page is scrolled); `list` is every match, which «تحديد الكل» selects. */
function Table({ list, rows, onMore, checked, setChecked, fav, toggleFav, onOpen, sort, setSort }: { list: HubDoctor[]; rows: HubDoctor[]; onMore: () => void; checked: string[]; setChecked: (f: (x: string[]) => string[]) => void; fav: string[]; toggleFav: (id: string) => void; onOpen: (d: HubDoctor) => void; sort: { k: string; dir: 1 | -1 }; setSort: (s: { k: string; dir: 1 | -1 }) => void }) {
  const th = (k: string, l: string) => <th onClick={() => setSort({ k, dir: sort.k === k ? (sort.dir === 1 ? -1 : 1) : k === "name" ? 1 : -1 })} className="p-3 text-right cursor-pointer select-none hover:text-[var(--ink)] whitespace-nowrap">{l}{sort.k === k ? (sort.dir === 1 ? " ▲" : " ▼") : ""}</th>;
  const allOn = list.length > 0 && list.every(d => checked.includes(d.id));
  // the table scrolls inside its own box, so the next rows are asked for when the end of that box comes near
  const box = useRef<HTMLDivElement | null>(null), end = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    const el = end.current; if (!el || typeof IntersectionObserver === "undefined") return;
    const io = new IntersectionObserver(es => { if (es.some(e => e.isIntersecting)) onMore(); }, { root: box.current, rootMargin: "400px 0px" });
    io.observe(el); return () => io.disconnect();
  }, [rows.length, list.length]); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <div className="es-card !p-0 overflow-hidden">
      <div ref={box} className="overflow-auto max-h-[72vh]">
        <table className="w-full text-sm">
          <thead className="sticky top-0 z-10 bg-[var(--surface-2)] text-xs text-[var(--muted)]"><tr>
            <th className="p-3 w-8"><input type="checkbox" aria-label="تحديد كل الأطباء المطابقين" checked={allOn} onChange={() => setChecked(() => allOn ? [] : list.map(d => d.id))} /></th>
            {th("name", "الطبيب")}<th className="p-3 text-right">العيادة</th>{th("last", "الحالة")}{th("visits", "زيارات")}{th("interest", "اهتمام")}{th("samples", "عينات")}<th className="p-3 text-right">متابعة / خطة</th><th className="p-3 text-right">آخر ملاحظة</th><th className="p-3" />
          </tr></thead>
          <tbody>{rows.map(d => { const ip = interestPct(d); return (
            <tr key={d.id} onClick={() => onOpen(d)} className={`border-t border-[var(--border)] cursor-pointer transition-colors hover:bg-[var(--surface-3)] ${checked.includes(d.id) ? "bg-[var(--accent-soft)]" : ""} ${d.paused ? "opacity-60" : ""}`}>
              <td className="p-3" onClick={e => e.stopPropagation()}><input type="checkbox" aria-label={`تحديد ${d.name}`} checked={checked.includes(d.id)} onChange={() => setChecked(x => x.includes(d.id) ? x.filter(y => y !== d.id) : [...x, d.id])} /></td>
              <td className="p-3"><div className="flex items-center gap-2"><ClassMark cls={d.classification} /><div className="min-w-0"><button type="button" onClick={e => { e.stopPropagation(); onOpen(d); }} className="text-right font-semibold text-[var(--ink)] hover:underline" dir="auto">{d.name}</button><div className="text-[11px] text-[var(--muted)]">{d.specialty || ""}</div>{d.email && <a href={`mailto:${d.email}`} onClick={e => e.stopPropagation()} dir="ltr" className="block truncate max-w-[14rem] text-[11px] text-[var(--accent-text)] hover:underline">{d.email}</a>}</div></div></td>
              <td className="p-3 text-xs"><div>{d.clinic_name || "—"}</div><div className="text-[var(--muted)]">{d.city}</div></td>
              <td className="p-3"><div className="flex flex-wrap gap-1">{d.paused && <PausedPill />}<HealthPill d={d} /></div></td>
              <td className="p-3 font-semibold">{d.visits}<span className="text-[10px] text-[var(--muted)] font-normal"> / {d.total_visits}</span></td>
              <td className="p-3">{ip === null ? <span className="text-[var(--muted)]">—</span> : <div className="w-20"><div className="text-xs font-semibold">{ip}%</div><div className="h-1.5 rounded-full bg-[var(--surface-2)]"><div className={`h-full rounded-full ${ip >= 50 ? "bg-[var(--accent-strong)]" : ip >= 25 ? "bg-[var(--warn)]" : "bg-[var(--danger)]"}`} style={{ width: `${ip}%` }} /></div></div>}</td>
              <td className="p-3 font-semibold">{d.samples}</td>
              <td className="p-3 text-xs whitespace-nowrap">{d.next_follow_up && <div className="flex items-center gap-1 text-[var(--warn)] font-medium"><Icon name="repeat" size={13} />{fmtD(d.next_follow_up)}</div>}{d.in_plan_next && <div className="flex items-center gap-1 text-[var(--ink)] font-medium"><Icon name="calendar" size={13} />{fmtD(d.in_plan_next)}</div>}{!d.next_follow_up && !d.in_plan_next && <span className="text-[var(--muted)]">—</span>}</td>
              <td className="p-3 text-xs text-[var(--muted)] max-w-[260px]"><div className="line-clamp-2">{d.last_note || "—"}</div></td>
              <td className="p-3" onClick={e => e.stopPropagation()}><button onClick={() => toggleFav(d.id)} aria-label="المفضلة" aria-pressed={fav.includes(d.id)} className={fav.includes(d.id) ? "text-[var(--warn)]" : "text-[var(--surface-3)] hover:text-[var(--warn)]"}><Icon name="star" size={18} /></button></td>
            </tr>); })}</tbody>
        </table>
        {list.length > rows.length && <div ref={end} className="flex justify-center p-3"><button type="button" onClick={onMore} className="es-btn-soft">عرض المزيد ({list.length - rows.length} متبقٍ)</button></div>}
      </div>
      <div className="px-4 py-2 text-xs text-[var(--muted)] border-t border-[var(--border)]">{list.length} طبيب — حدد أكثر من طبيب لإضافتهم إلى الخطة أو تصديرهم</div>
    </div>
  );
}

function BulkBar({ n, onPlan, exportHref, onClear, onPause, onFocus }: { n: number; onFocus?: () => void; onPlan?: (d: string) => void; exportHref?: string; onClear: () => void; onPause?: (paused: boolean) => void }) {
  const [d, setD] = useState(addDays(today(), 1));
  return (
    <div className="es-hero !rounded-2xl !p-3 flex flex-wrap items-center gap-2 sticky top-[7.5rem] z-10">
      <span className="font-semibold">{n} طبيب محدد</span>
      <div className="flex items-center gap-1.5 mr-auto">
        {onPlan && <>
          <span className="text-xs opacity-80">إضافة للخطة يوم</span>
          <input type="date" value={d} min={today()} onChange={e => setD(e.target.value)} className="rounded-lg bg-[var(--surface)] text-[var(--ink)] px-2 py-1.5 text-sm" />
          <button onClick={() => onPlan(d)} className="rounded-lg bg-[var(--surface)] text-[var(--ink)] px-3 py-1.5 text-sm font-semibold">إضافة</button>
        </>}
        {onFocus && <button onClick={onFocus} className="rounded-lg bg-[var(--surface)] px-3 py-1.5 text-sm font-semibold text-[var(--ink)]">أضف لأطباء التركيز</button>}
        {onPause && <button onClick={() => onPause(true)} className="rounded-lg bg-[var(--surface)] px-3 py-1.5 text-sm font-semibold text-[var(--ink)]" title="لن تزورهم هذا الشهر، ويُستبعدون من حساب التغطية">إيقاف هذا الشهر</button>}
        {onPause && <button onClick={() => onPause(false)} className="rounded-lg bg-[var(--surface)] px-3 py-1.5 text-sm font-semibold text-[var(--ink)]">إعادتهم</button>}
        {exportHref && <a href={exportHref} className="rounded-lg bg-[var(--surface)] px-3 py-1.5 text-sm font-semibold text-[var(--ink)]">Excel</a>}
        <button onClick={onClear} aria-label="إلغاء التحديد" className="rounded-lg px-2 opacity-80"><Icon name="x" size={16} /></button>
      </div>
    </div>
  );
}

type Ctx = { history: Array<{ id: string; visited_at: string; status: string; notes: string; rep_name: string; presented: Array<{ product_id: string; name: string; reaction: string }> }>; followups: Array<{ due: string; note: string }>; plan: { product_name: string | null } | null };
const RX: Record<string, string> = { interested: "bg-[var(--accent-strong)]", neutral: "bg-[var(--surface-3)]", not_interested: "bg-[var(--danger)]" };
function QuickView({ d, isAdmin, accounts, onClose, onPlan, onEdit, fav, toggleFav, sheet, onPause, monthName, inline = false }: { inline?: boolean; d: HubDoctor; isAdmin: boolean; accounts: boolean; onClose: () => void; onPlan?: (date: string) => void; onEdit: () => void; fav: boolean; toggleFav: () => void; sheet: boolean; onPause?: (paused: boolean) => void; monthName: string }) {
  const [ctx, setCtx] = useState<Ctx | null>(null);
  const [date, setDate] = useState(addDays(today(), 1));
  useEffect(() => { fetch(`/api/visits/context?doctorId=${d.id}`).then(r => r.ok ? r.json() : null).then(setCtx).catch(() => {}); }, [d.id]);
  useEffect(() => { if (inline) return; const k = (e: KeyboardEvent) => e.key === "Escape" && onClose(); window.addEventListener("keydown", k); return () => window.removeEventListener("keydown", k); }, [onClose, inline]);
  const ip = interestPct(d); const phone = (d.phone || "").replace(/\s/g, "");
  return (
    <div className={inline ? "" : "fixed inset-0 z-50 bg-[color-mix(in_oklab,var(--ink)_60%,transparent)]"} onClick={inline ? undefined : onClose}>
      <div dir="rtl" onClick={e => e.stopPropagation()} className={inline ? "es-card-in max-h-[calc(100vh-11rem)] space-y-4 overflow-y-auto rounded-[26px] bg-[var(--surface)] p-5 " : sheet ? "absolute inset-x-0 bottom-0 max-h-[88vh] overflow-y-auto rounded-t-3xl bg-[var(--surface)] p-4 space-y-3" : "absolute top-0 bottom-0 right-0 w-[min(440px,95vw)] overflow-y-auto bg-[var(--surface)] p-5 space-y-4 "}>
        {sheet && <div className="mx-auto h-1.5 w-12 rounded-full bg-[var(--surface-3)]" />}
        <div className="flex items-start gap-3">
          <ClassMark cls={d.classification} />
          <div className="min-w-0 flex-1"><div className="es-card-title !text-lg">{d.name}</div><div className="text-sm text-[var(--muted)]">{[d.specialty, d.clinic_name, d.city].filter(Boolean).join(" · ")}</div>{d.clinics && <div className="text-xs text-[var(--muted)]" dir="auto">ويعمل أيضًا في: {d.clinics.filter(c => !c.main).map(c => c.name).join("، ")}</div>}<div className="mt-1.5"><HealthPill d={d} /></div></div>
          <button onClick={toggleFav} aria-label="المفضلة" aria-pressed={fav} className={`es-iconbtn ${fav ? "!text-[var(--warn)]" : ""}`}><Icon name="star" size={20} /></button>
          <button onClick={onClose} aria-label="إغلاق" className="es-iconbtn"><Icon name="x" size={18} /></button>
        </div>
        <div className="grid grid-cols-4 gap-2 text-center"><Stat l="زيارات" v={d.visits} /><Stat l="اهتمام" v={ip === null ? "—" : `${ip}%`} /><Stat l="عينات" v={d.samples} /><Stat l="طلبات" v={d.orders} /></div>
        {(d.phone || d.email) && <div className="space-y-1 rounded-2xl bg-[var(--surface-2)] px-3 py-2 text-sm">
          {d.phone && <div className="flex items-center gap-2"><span className="text-[var(--muted)] text-xs w-12">الجوال</span><a href={`tel:${phone}`} dir="ltr" className="font-semibold text-[var(--ink)]">{d.phone}</a></div>}
          {d.email && <div className="flex items-center gap-2 min-w-0"><span className="text-[var(--muted)] text-xs w-12 shrink-0">البريد الإلكتروني</span><a href={`mailto:${d.email}`} dir="ltr" className="truncate font-semibold text-[var(--accent-text)] hover:underline">{d.email}</a></div>}
        </div>}
        {d.gap_days && <div className="text-xs text-[var(--muted)]">فئة {d.classification}: الزيارة المطلوبة كل {d.gap_days} يوم{d.days_since !== null ? ` — آخر زيارة من ${d.days_since} يوم` : " — لم تتم زيارته بعد"}</div>}
        <div className="grid grid-cols-2 gap-2 text-sm font-semibold">
          {!isAdmin && <Link href={`/visits/new?doctorId=${d.id}`} className="es-btn-accent col-span-2">ابدأ زيارة الآن</Link>}
          {phone && <a href={`tel:${phone}`} className="es-btn-soft !min-h-11"><Icon name="phone" size={16} />اتصال</a>}
          <Link href={`/doctors/${d.id}`} className="es-btn-soft !min-h-11">الملف الكامل</Link>
          {onPause && <button onClick={() => onPause(!d.paused)} className={`col-span-2 flex min-h-11 items-center justify-center gap-2 rounded-2xl transition ${d.paused ? TONE.ok : "bg-[var(--surface-2)] text-[var(--ink-soft)] hover:bg-[var(--surface-3)]"}`}>{d.paused ? `إعادته لشهر ${monthName}` : `إيقافه لشهر ${monthName}`}<span className="text-[10.5px] font-normal opacity-70">{d.paused ? "سيعود إلى حساب التغطية" : "لن يُحتسب في التغطية"}</span></button>}
          <button onClick={onEdit} className="es-btn-soft !min-h-11">{isAdmin ? "تعديل البيانات" : "طلب تعديل"}</button>
          {isAdmin && <Link href={`/admin/reports?view=market&from=${addDays(today(), -89)}&to=${today()}`} className="es-btn-soft !min-h-11">التقارير</Link>}
        </div>
        {onPlan ? <div className="rounded-2xl bg-[var(--accent-soft)] p-3">
          <div className="text-xs font-semibold text-[var(--muted)] mb-1.5">إضافة لخطة زياراتي</div>
          <div className="flex gap-2"><input type="date" value={date} min={today()} onChange={e => setDate(e.target.value)} className={`${FIELD} !h-10 !rounded-xl !bg-[var(--surface)] flex-1`} /><button onClick={() => onPlan(date)} className="es-btn-accent !min-h-10 !rounded-xl !px-4 !text-sm">إضافة</button></div>
          {d.in_plan_next && <div className="text-[11px] text-[var(--ink)] mt-1">موجود في الخطة يوم {fmtD(d.in_plan_next)}</div>}
        </div> : d.in_plan_next && <div className="rounded-2xl bg-[var(--accent-soft)] p-3 text-[11px] text-[var(--ink)]">موجود في الخطة يوم {fmtD(d.in_plan_next)}</div>}
        {accounts && <ClinicMini clinicId={d.clinic_id} clinicName={d.clinic_name} />}
        <DoctorStagesBlock doctorId={d.id} />
        <DoctorCompetitorsBlock doctorId={d.id} />
        {ctx?.followups?.length ? <div className={`rounded-2xl p-3 text-sm space-y-1 ${TONE.warn}`}>{ctx.followups.map((f, i) => <div key={i} className="flex items-center gap-1.5"><Icon name="repeat" size={14} /><b>{fmtD(f.due)}</b>{f.note ? ` — ${f.note}` : ""}</div>)}</div> : null}
        <div>
          <div className="es-card-title !text-sm mb-2">آخر الزيارات</div>
          {!ctx && <div className="space-y-2">{[0, 1].map(i => <div key={i} className="es-shimmer h-16 rounded-2xl" />)}</div>}
          {ctx && !ctx.history.length && <div className="text-sm text-[var(--muted)]">لا توجد زيارات بعد</div>}
          <div className="space-y-2">{ctx?.history.map(h => <div key={h.id} className="rounded-2xl bg-[var(--surface-2)] p-3 text-sm">
            <div className="flex justify-between text-[11px] text-[var(--muted)]"><span>{fmtD(h.visited_at)} · {h.rep_name}</span><span>{visitStatusLabel(h.status)}</span></div>
            {h.presented.length > 0 && <div className="flex flex-wrap gap-1 my-1">{h.presented.map(p => <span key={p.product_id} className="inline-flex items-center gap-1 rounded-full bg-[var(--surface)] px-2 py-0.5 text-[11px] font-medium"><i className={`h-1.5 w-1.5 rounded-full ${RX[p.reaction] || "bg-[var(--surface-3)]"}`} />{p.name}</span>)}</div>}
            {h.notes && <div className="text-xs leading-5 line-clamp-3">{h.notes}</div>}
          </div>)}</div>
        </div>
      </div>
    </div>
  );
}

type ClinicGroup = { key: string; id: string | null; name: string; city: string | null; ds: HubDoctor[]; visits: number; overdue: number; never: number; covered: number; a: number; last: number | null };
const normName = (s: string | null) => (s || "").trim().toLowerCase();
function balanceOf(g: ClinicGroup, bal: ClinicBalance[] | null) {
  if (!bal) return undefined;
  return (g.id && bal.find(b => b.id === g.id)) || bal.find(b => normName(b.name) === normName(g.name)) || null;
}

function Clinics({ rows, bal, onOpen }: { rows: HubDoctor[]; bal: ClinicBalance[] | null; onOpen: (g: ClinicGroup) => void }) {
  const groups = useMemo(() => {
    // one card per real clinic (by id); doctors without a clinic id fall back to the clinic name they carry
    const m = new Map<string, HubDoctor[]>();
    for (const d of rows) { const k = d.clinic_id || `n:${normName(d.clinic_name) || "—"}`; (m.get(k) || m.set(k, []).get(k)!).push(d); }
    return [...m.entries()].map(([key, ds]): ClinicGroup => {
      const names = new Map<string, number>(); for (const d of ds) if (d.clinic_name) names.set(d.clinic_name, (names.get(d.clinic_name) || 0) + 1);
      const name = [...names.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] || "بدون عيادة";
      return { key, id: key.startsWith("n:") ? null : key, name, city: ds[0].city, ds, visits: ds.reduce((a, d) => a + d.visits, 0), overdue: ds.filter(d => health(d) === "overdue").length, never: ds.filter(d => health(d) === "never").length,
        covered: ds.filter(d => d.visits > 0).length, a: ds.filter(d => d.classification === "A").length, last: ds.map(d => d.days_since).filter((x): x is number => x !== null).sort((a, b) => a - b)[0] ?? null };
    }).sort((a, b) => b.overdue + b.never - (a.overdue + a.never) || b.ds.length - a.ds.length);
  }, [rows]);
  return (
    <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
      {groups.map((g, i) => { const cov = Math.round((g.covered / g.ds.length) * 100); const b = balanceOf(g, bal); return (
        <button key={g.key} type="button" onClick={() => onOpen(g)} style={{ animationDelay: `${Math.min(i, 12) * 40}ms` }} aria-label={`تفاصيل ${g.name}`}
          className="es-card es-card-in group flex flex-col text-right transition hover:bg-[var(--surface-2)]">
          <div className="flex items-start gap-3">
            <div className="grid h-11 w-11 shrink-0 place-items-center rounded-2xl bg-[var(--accent-soft)] text-[var(--accent-text)]"><Icon name="clinic" size={20} /></div>
            <div className="min-w-0 flex-1"><div className="truncate font-semibold text-[var(--ink)]" dir="auto">{g.name}</div><div className="text-xs text-[var(--muted)]">{g.city || "—"} · {g.ds.length} طبيب{g.a ? ` · ${g.a} فئة A` : ""}</div></div>
            <span className="mt-1 text-[var(--muted)] transition group-hover:-translate-x-1"><Icon name="chevron-left" size={16} /></span>
          </div>
          <div className="mt-3"><div className="mb-1 flex justify-between text-xs"><span className="text-[var(--muted)]">التغطية في الفترة</span><b>{g.covered}/{g.ds.length}</b></div><div className="h-2 overflow-hidden rounded-full bg-[var(--surface-2)]"><div className={`h-full rounded-full transition-all duration-700 ${cov >= 70 ? "bg-[var(--accent-strong)]" : cov >= 40 ? "bg-[var(--warn)]" : "bg-[var(--danger)]"}`} style={{ width: `${cov}%` }} /></div></div>
          <div className="mt-3 flex flex-wrap gap-1.5 text-[11px] font-medium">
            <span className="rounded-full bg-[var(--surface-2)] px-2 py-0.5">{g.visits} زيارة</span>
            {g.overdue > 0 && <span className="rounded-full bg-[color-mix(in_oklab,var(--danger)_12%,var(--surface))] px-2 py-0.5 text-[var(--danger)]">{g.overdue} متأخر</span>}
            {g.never > 0 && <span className="rounded-full bg-[var(--surface-2)] px-2 py-0.5 text-[var(--ink-soft)]">{g.never} لم تتم زيارتهم</span>}
            <span className="rounded-full bg-[var(--surface-2)] px-2 py-0.5">آخر زيارة: {g.last === null ? "—" : g.last === 0 ? "اليوم" : `من ${g.last} يوم`}</span>
          </div>
          {b?.shared && <div className="mt-3 text-[10.5px] font-medium text-[var(--muted)]">حساب مشترك</div>}
        </button>); })}
    </div>
  );
}

const ACC_STATUS: Record<string, [string, string]> = { stopped: ["توقفت عن الطلب", TONE.bad], declining: ["مشترياتها تتراجع", TONE.warn], ok: ["منتظمة", TONE.ok], none: ["لم تطلب بعد", TONE.mute] };
type ClinicAcc = Account & { customers: string[]; branches?: string[] };
function ClinicPanel({ g, canLink, accounts, sheet, onClose, onDoctor, onFilter }: { g: ClinicGroup; canLink: boolean; accounts: boolean; sheet: boolean; onClose: () => void; onDoctor: (d: HubDoctor) => void; onFilter: () => void }) {
  const [data, setData] = useState<{ clinic: { id: string; name: string; city: string | null } | null; account: ClinicAcc | null } | null>(null);
  const [inv, setInv] = useState(false);
  useEffect(() => {
    if (!accounts) return;
    let on = true; setData(null);
    const qs = g.id ? `id=${g.id}` : `name=${encodeURIComponent(g.name)}`;
    fetch(`/api/clinics/account?${qs}`).then(r => r.ok ? r.json() : { clinic: null, account: null }).then(j => { if (on) setData(j); }).catch(() => { if (on) setData({ clinic: null, account: null }); });
    return () => { on = false; };
  }, [g.id, g.name, accounts]);
  useEffect(() => { const k = (e: KeyboardEvent) => e.key === "Escape" && onClose(); window.addEventListener("keydown", k); return () => window.removeEventListener("keydown", k); }, [onClose]);
  const a = data?.account || null;
  const docs = [...g.ds].sort((x, y) => { const p = (d: HubDoctor) => ({ overdue: 0, never: 1, soon: 2, ok: 3 })[health(d)]; return p(x) - p(y) || (x.classification || "Z").localeCompare(y.classification || "Z"); });
  const maxNet = a?.products.reduce((m, p) => Math.max(m, p.net), 0) || 1;
  const [sl, sc] = a ? ACC_STATUS[a.status] : ["", ""];
  // portal: the page wrapper animates with a transform, which would trap a fixed panel inside it
  return createPortal(
    <div className="fixed inset-0 z-[60] bg-[color-mix(in_oklab,var(--ink)_40%,transparent)] backdrop-blur-[2px]" onClick={onClose}>
      <section dir="rtl" role="dialog" aria-modal="true" aria-label={`تفاصيل ${g.name}`} onClick={e => e.stopPropagation()}
        className={`flex flex-col overflow-hidden bg-[var(--surface-2)] ${sheet ? "es-sheet-up absolute inset-x-0 bottom-0 max-h-[90vh] rounded-t-[26px]" : "es-drawer-in absolute inset-y-0 right-0 w-[min(500px,96vw)]"}`}>
        <div className="shrink-0 bg-[var(--surface)] px-5 pb-4 pt-3">
          {sheet && <div className="mx-auto mb-3 h-1.5 w-12 rounded-full bg-[var(--surface-3)]" />}
          <div className="flex items-start gap-3">
            <div className="grid h-12 w-12 shrink-0 place-items-center rounded-2xl bg-[var(--accent-soft)] text-[var(--accent-text)]"><Icon name="clinic" size={22} /></div>
            <div className="min-w-0 flex-1">
              <h2 className="es-card-title !text-lg" dir="auto">{data?.clinic?.name || g.name}</h2>
              <div className="mt-0.5 text-xs text-[var(--muted)]">{[data?.clinic?.city || g.city, `${g.ds.length} طبيب`, a ? `من دفترة · ${a.customers.join("، ")}` : ""].filter(Boolean).join(" · ")}</div>
              {a && <span className={`mt-2 inline-flex rounded-full px-3 py-1 text-xs font-medium ${sc}`}>{sl}</span>}
            </div>
            <button type="button" onClick={onClose} className="es-iconbtn shrink-0" aria-label="إغلاق"><Icon name="x" size={18} /></button>
          </div>
        </div>

        <div className="min-h-0 flex-1 space-y-4 overflow-y-auto p-4 sm:p-5">
          <div className="grid grid-cols-3 gap-2 text-center">
            <div className="rounded-2xl bg-[var(--surface)] p-2.5"><div className="text-lg font-semibold text-[var(--ink)]">{g.covered}/{g.ds.length}</div><div className="text-[10.5px] text-[var(--muted)]">تمت زيارتهم في الفترة</div></div>
            <div className="rounded-2xl bg-[var(--surface)] p-2.5"><div className="text-lg font-semibold text-[var(--ink)]">{g.visits}</div><div className="text-[10.5px] text-[var(--muted)]">زيارة</div></div>
            <div className="rounded-2xl bg-[var(--surface)] p-2.5"><div className={`text-lg font-semibold ${g.overdue ? "text-[var(--danger)]" : "text-[var(--ink)]"}`}>{g.overdue}</div><div className="text-[10.5px] text-[var(--muted)]">طبيب متأخر</div></div>
          </div>

          {!accounts ? null : !data ? <div className="space-y-2">{[0, 1, 2, 3].map(i => <div key={i} className="es-shimmer h-14 rounded-2xl" />)}</div>
            : !a ? <div className="rounded-2xl bg-[var(--surface)] p-5 text-center text-sm text-[var(--muted)]">هذه العيادة غير مربوطة بعميل في دفترة، لذا لا تظهر مشترياتها ولا مديونيتها.
              {canLink && <Link href="/sales?tab=settings" className="mt-2 block text-xs font-semibold text-[var(--accent-text)] hover:underline">اربطها من صفحة دفترة ‹</Link>}</div>
            : <>
              {a.branches && a.branches.length > 0 && <div className="rounded-2xl bg-[var(--accent-soft)] p-3 text-xs leading-6 text-[var(--accent-text)]">هذا الحساب مشترك مع {a.branches.length} {a.branches.length === 1 ? "فرع آخر" : "فروع أخرى"}: <b dir="auto">{a.branches.join("، ")}</b>. المديونية والمشتريات للشركة كلها، وليست لهذا الفرع فقط.</div>}
              <div className="grid grid-cols-2 gap-2">
                <AccTile l="آخر طلب" v={a.orders.last ? fmtD(a.orders.last) : "—"} s={a.orders.days_since !== null ? `من ${a.orders.days_since} يوم` : undefined} tone={a.status === "stopped" ? "bad" : undefined} />
                <AccTile l="تطلب كل" v={a.orders.usual_gap ? `${a.orders.usual_gap} يوم` : "—"} s={a.orders.next_expected ? `الطلب القادم المتوقع ${fmtD(a.orders.next_expected)}` : `${a.orders.count} طلب`} />
                <AccTile l="آخر 3 شهور" v={sar(a.sales.last90)} s={a.sales.change !== null ? `${a.sales.change > 0 ? "+" : ""}${a.sales.change}% عن الفترة السابقة` : `متوسط الشهر ${sar(a.sales.monthly_avg)}`} tone={a.sales.change !== null ? (a.sales.change < -30 ? "bad" : a.sales.change > 0 ? "good" : undefined) : undefined} />
              </div>
              {a.products.length > 0 && <div className="rounded-2xl bg-[var(--surface)] p-3.5">
                <div className="mb-2.5 text-sm font-semibold text-[var(--ink)]">ما تشتريه <span className="text-[11px] font-normal text-[var(--muted)]">(آخر 12 شهر، قبل الضريبة)</span></div>
                <ul className="space-y-2.5">{a.products.slice(0, 8).map(p => <li key={p.item}>
                  <div className="flex items-baseline justify-between gap-2 text-xs"><span className="min-w-0 truncate font-semibold" dir="auto">{p.item}</span><b className="shrink-0 text-[var(--ink)]">{sar(p.net)}</b></div>
                  <div className="mt-1 flex items-center gap-2 text-[10.5px] text-[var(--muted)]"><span className="shrink-0">{p.qty.toLocaleString("en-US")} قطعة · {p.orders} طلب · آخر مرة {fmtD(p.last)}</span>
                    <span className="h-1.5 flex-1 overflow-hidden rounded-full bg-[var(--surface-2)]"><span className="es-grow block h-full rounded-full bg-[var(--accent-strong)]" style={{ width: `${Math.max(4, p.net / maxNet * 100)}%` }} /></span></div>
                </li>)}</ul>
              </div>}
              {a.balance.open.length > 0 && <div className="rounded-2xl bg-[var(--surface)]">
                <button type="button" onClick={() => setInv(x => !x)} aria-expanded={inv} className="flex w-full items-center justify-between p-3.5 text-sm font-semibold text-[var(--ink)]">الفواتير المفتوحة ({a.balance.open_count})<span className={`transition ${inv ? "rotate-180" : ""}`}><Icon name="chevron" size={16} /></span></button>
                {inv && <ul className="divide-y divide-[var(--border)] text-xs">{a.balance.open.map(i => <li key={i.id} className="flex flex-wrap items-center justify-between gap-2 px-3.5 py-2.5">
                  <span><b>#{i.no}</b> <span className="text-[var(--muted)]">· {fmtD(i.date)} · استحقاق {fmtD(i.due)}</span></span>
                  <span className="font-semibold">{sar(i.unpaid)}{i.days > 0 ? <span className="mr-1.5 rounded-full bg-[color-mix(in_oklab,var(--danger)_12%,var(--surface))] px-2 py-0.5 text-[10.5px] text-[var(--danger)]">متأخرة {i.days} يوم</span> : null}</span></li>)}</ul>}
              </div>}
            </>}

          <div>
            <div className="mb-2 text-sm font-semibold text-[var(--ink)]">أطباء العيادة <span className="text-[11px] font-normal text-[var(--muted)]">({g.ds.length})</span></div>
            <div className="space-y-1.5">{docs.map(d => <button key={d.id} type="button" onClick={() => onDoctor(d)} className="flex w-full items-center gap-3 rounded-2xl bg-[var(--surface)] p-2.5 text-right transition hover:bg-[var(--surface-3)]">
              <ClassMark cls={d.classification} />
              <span className="min-w-0 flex-1"><span className="block truncate text-sm font-semibold text-[var(--ink)]" dir="auto">{d.name}</span><span className="mt-0.5 block"><HealthPill d={d} /></span></span>
              <span className="text-[var(--muted)]"><Icon name="chevron-left" size={16} /></span></button>)}</div>
          </div>
        </div>

        <div className="shrink-0 bg-[var(--surface)] p-3"><button type="button" onClick={onFilter} className="es-btn-accent w-full">اعرض أطباءها في القائمة</button></div>
      </section>
      <style>{`.es-sheet-up{animation:esUp .32s cubic-bezier(.2,.8,.2,1)}.es-drawer-in{animation:esIn .32s cubic-bezier(.2,.8,.2,1)}.es-grow{animation:esGrow .9s ease-out}
 @keyframes esUp{from{transform:translateY(40px);opacity:0}to{transform:none;opacity:1}}@keyframes esIn{from{transform:translateX(40px);opacity:0}to{transform:none;opacity:1}}@keyframes esGrow{from{width:0}}`}</style>
    </div>, document.body);
}
function AccTile({ l, v, s, tone }: { l: string; v: string; s?: string; tone?: "bad" | "good" }) {
  return <div className="rounded-2xl bg-[var(--surface)] p-3"><div className="text-[10.5px] text-[var(--muted)]">{l}</div>
    <div className={`mt-1 text-base font-semibold ${tone === "bad" ? "text-[var(--danger)]" : tone === "good" ? "text-[var(--accent-text)]" : "text-[var(--ink)]"}`}>{v}</div>{s && <div className="mt-0.5 text-[10.5px] text-[var(--muted)]">{s}</div>}</div>;
}

const InsightKpi = ({ l, v, s, c = "" }: { l: string; v: string | number; s?: string; c?: string }) => <div className="es-card"><div className="es-card-sub">{l}</div><div className={`es-num es-num-md mt-1 text-[var(--ink)] ${c}`}>{v}</div>{s && <div className="text-[11px] text-[var(--muted)]">{s}</div>}</div>;
const InsightList = ({ title, list, metric, empty, onOpen }: { title: string; list: HubDoctor[]; metric: (d: HubDoctor) => string; empty: string; onOpen: (d: HubDoctor) => void }) => (
    <div className="es-card"><Head className="mb-3" title={title} />
      {list.length ? <div className="divide-y divide-[var(--border)]">{list.map((d, i) => <button key={d.id} onClick={() => onOpen(d)} className="w-full flex items-center gap-2 py-2 text-right hover:bg-[var(--surface-2)] rounded-xl px-1.5"><span className="w-5 text-xs text-[var(--muted)]">{i + 1}</span><ClassMark cls={d.classification} /><div className="min-w-0 flex-1"><div className="text-sm font-semibold truncate">{d.name}</div><div className="text-[11px] text-[var(--muted)] truncate">{d.clinic_name}</div></div><span className="text-sm font-semibold whitespace-nowrap">{metric(d)}</span></button>)}</div> : <div className="text-sm text-[var(--muted)] py-4 text-center">{empty}</div>}
    </div>);

function Insights({ rows, days, onPick, onOpen }: { rows: HubDoctor[]; days: number; onPick: (t: Tag, cls: string) => void; onOpen: (d: HubDoctor) => void }) {
  const covered = rows.filter(d => d.visits > 0).length;
  const pres = rows.reduce((a, d) => a + d.presented, 0), intr = rows.reduce((a, d) => a + d.interested, 0);
  const byClass = ["A", "B", "C"].map(c => { const xs = rows.filter(d => clsOf(d) === c); return { c, total: xs.length, covered: xs.filter(d => d.visits > 0).length, onTime: xs.filter(d => health(d) === "ok" || health(d) === "soon").length, overdue: xs.filter(d => health(d) === "overdue" || health(d) === "never").length }; });
  const byCity = [...new Set(rows.map(d => d.city || "غير محدد"))].map(c => { const xs = rows.filter(d => (d.city || "غير محدد") === c); return { c, total: xs.length, covered: xs.filter(d => d.visits > 0).length, visits: xs.reduce((a, d) => a + d.visits, 0) }; }).sort((a, b) => b.total - a.total);
  const top = [...rows].filter(d => d.visits).sort((a, b) => b.visits - a.visits).slice(0, 8);
  const hot = [...rows].filter(d => d.presented >= 2).sort((a, b) => (interestPct(b) ?? 0) - (interestPct(a) ?? 0) || b.presented - a.presented).slice(0, 8);
  const cold = [...rows].filter(d => clsOf(d) !== "C" && (health(d) === "overdue" || health(d) === "never")).sort((a, b) => (a.classification || "").localeCompare(b.classification || "") || (b.days_since ?? 9999) - (a.days_since ?? 9999)).slice(0, 8);
  return (
    <div className="space-y-3">
      <div className="grid grid-cols-2 lg:grid-cols-5 gap-3">
        <InsightKpi l="الأطباء" v={rows.length} /><InsightKpi l={`تمت زيارتهم في ${days} يوم`} v={`${covered}`} s={`${rows.length ? Math.round((covered / rows.length) * 100) : 0}% تغطية`} />
        <InsightKpi l="متأخرون عن موعدهم" v={rows.filter(d => health(d) === "overdue").length} c="text-[var(--danger)]" /><InsightKpi l="لم تتم زيارتهم بعد" v={rows.filter(d => health(d) === "never").length} />
        <InsightKpi l="نسبة الاهتمام" v={pres ? `${Math.round((intr / pres) * 100)}%` : "—"} s={`${pres} مرة شرح`} />
      </div>
      <div className="grid lg:grid-cols-2 gap-3">
        <div className="es-card"><Head className="mb-3" title="التغطية حسب الفئة" />
          <div className="space-y-3">{byClass.map(x => <button key={x.c} onClick={() => onPick("late", x.c)} title="عرض المتأخرين غير المدرجين في خطة" className="w-full text-right group">
            <div className="flex items-center justify-between text-sm mb-1"><span className="font-semibold">فئة {x.c} <span className="text-[var(--muted)] font-normal">({x.total})</span></span><span className="text-xs"><span className="text-[var(--accent-text)] font-semibold">{x.onTime} في الموعد</span> · <span className="text-[var(--danger)] font-semibold group-hover:underline">{x.overdue} يحتاجون إلى زيارة</span></span></div>
            <div className="flex h-3 rounded-full overflow-hidden bg-[var(--surface-2)]"><i className="bg-[var(--accent-strong)]" style={{ width: `${x.total ? (x.onTime / x.total) * 100 : 0}%` }} /><i className="bg-[var(--danger)]" style={{ width: `${x.total ? (x.overdue / x.total) * 100 : 0}%` }} /></div>
          </button>)}</div>
        </div>
        <div className="es-card overflow-x-auto"><Head className="mb-3" title="حسب المدينة" />
          <table className="w-full text-sm"><thead className="text-xs text-[var(--muted)]"><tr><th className="text-right pb-2">المدينة</th><th className="pb-2">أطباء</th><th className="pb-2">تمت زيارتهم</th><th className="pb-2">زيارات</th><th className="pb-2 w-28">تغطية</th></tr></thead>
            <tbody>{byCity.map(x => { const p = x.total ? Math.round((x.covered / x.total) * 100) : 0; return <tr key={x.c} className="border-t border-[var(--border)]"><td className="py-2 font-semibold">{x.c}</td><td className="text-center">{x.total}</td><td className="text-center">{x.covered}</td><td className="text-center">{x.visits}</td><td><div className="h-2 rounded-full bg-[var(--surface-2)]"><div className="h-full rounded-full bg-[var(--accent)]" style={{ width: `${p}%` }} /></div></td></tr>; })}</tbody></table>
        </div>
      </div>
      <div className="grid lg:grid-cols-3 gap-3">
        <InsightList onOpen={onOpen} title="أطباء A و B يحتاجون إلى زيارة" list={cold} metric={d => d.days_since === null ? "لم تتم زيارته" : `${d.days_since} يوم`} empty="الجميع في الموعد" />
        <InsightList onOpen={onOpen} title="الأكثر اهتماماً" list={hot} metric={d => `${interestPct(d)}%`} empty="لا يوجد شرح كافٍ بعد" />
        <InsightList onOpen={onOpen} title="الأكثر زيارة" list={top} metric={d => `${d.visits} زيارة`} empty="لا توجد زيارات في الفترة" />
      </div>
    </div>
  );
}

function MyRequests() {
  const [rows, setRows] = useState<Array<{ id: string; kind: string; status: string; payload: { name?: string }; admin_note: string; created_at: string }> | null>(null);
  useEffect(() => { fetch("/api/doctor-requests", { cache: "no-store" }).then(r => r.json()).then(j => setRows(j.requests || [])).catch(() => setRows([])); }, []);
  const S: Record<string, [string, string]> = { pending: ["معلّق لدى المدير", TONE.warn], approved: ["تمت الموافقة", TONE.ok], rejected: ["مرفوض", TONE.bad] };
  if (!rows) return <div className="es-shimmer h-24 rounded-[24px]" />;
  if (!rows.length) return <div className="es-card"><Empty title="لا توجد طلبات" /></div>;
  return <div className="space-y-2">{rows.map(r => <div key={r.id} className="es-card !p-3.5 flex items-center gap-3"><div className="flex-1"><div className="font-semibold">{r.kind === "create" ? "إضافة" : "تعديل"}: {r.payload?.name}</div><div className="text-xs text-[var(--muted)]">{fmtD(r.created_at)}{r.admin_note ? ` — ${r.admin_note}` : ""}</div></div><span className={`rounded-full px-2.5 py-1 text-xs font-medium ${S[r.status]?.[1] || ""}`}>{S[r.status]?.[0] || r.status}</span></div>)}</div>;
}

function DoctorForm({ form, setForm, isAdmin, cities, clinics, onSave }: { form: { doc: HubDoctor | null; f: Form }; setForm: (x: { doc: HubDoctor | null; f: Form } | null) => void; isAdmin: boolean; cities: string[]; clinics: string[]; onSave: () => void }) {
  const set = (k: keyof Form, v: string) => setForm({ ...form, f: { ...form.f, [k]: v } });
  const fld = `${FIELD} mt-1`;
  const ok = form.f.name.trim().length >= 2;
  return (
    <div className="fixed inset-0 z-50 bg-[color-mix(in_oklab,var(--ink)_60%,transparent)] grid place-items-end sm:place-items-center" onClick={() => setForm(null)}>
      <div dir="rtl" onClick={e => e.stopPropagation()} className="w-full sm:max-w-lg max-h-[92vh] overflow-y-auto rounded-t-3xl sm:rounded-3xl bg-[var(--surface)] p-5 space-y-3">
        <div className="flex items-center justify-between"><div className="es-card-title">{form.doc ? "تعديل طبيب" : "طبيب جديد"}</div><button onClick={() => setForm(null)} aria-label="إغلاق" className="es-iconbtn"><Icon name="x" size={18} /></button></div>
        {!isAdmin && <div className={`rounded-xl p-2.5 text-xs ${TONE.warn}`}>سيُرسل الطلب إلى المدير للموافقة قبل تنفيذه</div>}
        <label className="block"><span className="text-xs font-semibold text-[var(--muted)]">اسم الطبيب *</span><input value={form.f.name} onChange={e => set("name", e.target.value)} className={fld} /></label>
        <div className="grid grid-cols-2 gap-2">
          <label className="block"><span className="text-xs font-semibold text-[var(--muted)]">العيادة</span><input list="hub-clinics" value={form.f.clinic_name} onChange={e => set("clinic_name", e.target.value)} className={fld} /><datalist id="hub-clinics">{clinics.map(c => <option key={c} value={c} />)}</datalist></label>
          <label className="block"><span className="text-xs font-semibold text-[var(--muted)]">المدينة</span><input list="hub-cities" value={form.f.city} onChange={e => set("city", e.target.value)} className={fld} /><datalist id="hub-cities">{cities.map(c => <option key={c} value={c} />)}</datalist></label>
          <label className="block"><span className="text-xs font-semibold text-[var(--muted)]">التخصص</span><input value={form.f.specialty} onChange={e => set("specialty", e.target.value)} className={fld} /></label>
          <div><span className="text-xs font-semibold text-[var(--muted)]">الفئة</span><div className="grid grid-cols-3 gap-1">{["A", "B", "C"].map(c => <button key={c} type="button" onClick={() => set("classification", c)} className={`mt-1 h-11 rounded-xl text-sm font-semibold ${form.f.classification === c ? "bg-[var(--accent)] text-[var(--accent-ink)]" : "bg-[var(--field)] text-[var(--ink-soft)]"}`}>{c}</button>)}</div></div>
          <label className="block"><span className="text-xs font-semibold text-[var(--muted)]">الهاتف</span><input value={form.f.phone} onChange={e => set("phone", e.target.value)} className={fld} dir="ltr" /></label>
          <label className="block"><span className="text-xs font-semibold text-[var(--muted)]">البريد الإلكتروني</span><input value={form.f.email} onChange={e => set("email", e.target.value)} className={fld} dir="ltr" /></label>
        </div>
        <button onClick={onSave} disabled={!ok} className="es-btn-accent w-full disabled:opacity-40">{isAdmin ? "حفظ" : "إرسال الطلب"}</button>
      </div>
    </div>
  );
}
