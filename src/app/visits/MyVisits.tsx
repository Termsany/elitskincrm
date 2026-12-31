"use client";
import { addDays, riyadhToday } from "@/lib/fmt";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useToast } from "@/components/Toast";
import { REACTION_LABELS } from "@/lib/visit-entry";
import { canEditVisit, isDoneStatus, visitStatusLabel } from "@/lib/visit-workflow";
import type { OpenFollowup } from "@/lib/followups";
import { FollowupRow } from "@/components/FollowupRow";
import { Icon } from "@/components/Icon";
import { AREA, Head, Empty, FIELD, Pill, type Tone, ClassMark } from "@/components/ui";
import { saveUrl } from "@/lib/save-file";
import type { DoctorClinic } from "@/lib/visit-clinic";
import { OwedClinicDoctors } from "./ClinicDoctors";

type Item = { id: string; product_id: string; product_name: string; kind: "sample" | "order"; quantity: number; approval_status: string | null };
type V = { id: string; visited_at: string; created_at?: string; day: string; notes: string; status: string; sales_rep_id: string; doctor_id: string; doctor_name: string; clinic_name: string | null; city: string | null; cls: string | null;
  clinic_id: string | null; doctor_clinics: DoctorClinic[] | null;
  follow_up_at: string | null; follow_up_note: string; follow_up_open: boolean; items: Item[]; presented: Array<{ product_id: string; product_name: string; reaction: string }>; attachments: Array<{ id: string; file_name: string }> };
type Stats = { today: string; visits: number; result: number };
type Flag = "" | "followup" | "order" | "sample" | "noresult" | "cancelled";
const FLAGS: Array<[Flag, string]> = [["", "كل الحالات"], ["followup", "تحتاج متابعة"], ["order", "بها طلب"], ["sample", "بها عينات"], ["noresult", "بلا نتيجة"], ["cancelled", "ملغاة"]];
const PERIODS: Array<[string, string]> = [["week", "هذا الأسبوع"], ["month", "هذا الشهر"], ["all", "كل الفترات"]];
const PAGE = 40;
const dayTitle = (d: string, today: string) => d === today ? "اليوم" : d === addDays(today, -1) ? "أمس" : new Intl.DateTimeFormat("ar-EG-u-nu-latn", { weekday: "long", day: "numeric", month: "long", timeZone: "UTC" }).format(new Date(`${d}T12:00:00Z`));
const time = (s: string) => new Intl.DateTimeFormat("ar-EG-u-nu-latn", { hour: "numeric", minute: "2-digit", timeZone: "Asia/Riyadh" }).format(new Date(s));
const dm = (d: string) => `${Number(d.slice(8, 10))}/${Number(d.slice(5, 7))}`;
const RX: Record<string, Tone> = { interested: "ok", neutral: "mute", not_interested: "bad" };

/** The clinic the visit was in, among the doctor's clinics ("" when he has one only). */
const clinicOf = (v: V) => v.clinic_id ?? v.doctor_clinics?.find(c => c.main)?.id ?? "";

/** The rep's visits: open follow-ups first, then visits grouped by day with everything that happened and one-tap next steps. `initialVisit` opens one (from the home's plan). */
export default function MyVisits({ initialVisit = "" }: { initialVisit?: string }) {
  const toast = useToast();
  const [rows, setRows] = useState<V[]>([]); const [more, setMore] = useState(false); const [loading, setLoading] = useState(true);
  const [q, setQ] = useState(""); const [flag, setFlag] = useState<Flag>(""); const [period, setPeriod] = useState("month");
  const [stats, setStats] = useState<Stats | null>(null); const [fu, setFu] = useState<OpenFollowup[]>([]); const [showFu, setShowFu] = useState(false);
  const [open, setOpen] = useState(initialVisit); const [edit, setEdit] = useState<{ v: V; notes: string; status: string; follow: string; clinic: string } | null>(null);
  const today = stats?.today || riyadhToday();
  const seq = useRef(0);

  const params = useCallback((offset: number) => {
    const p = new URLSearchParams({ limit: String(PAGE), offset: String(offset) });
    if (q.trim()) p.set("q", q.trim());
    if (flag === "cancelled") p.set("status", "cancelled"); else if (flag) p.set("flag", flag);
    if (period !== "all") p.set("from", `${period === "week" ? addDays(today, -new Date(`${today}T12:00:00Z`).getUTCDay()) : `${today.slice(0, 7)}-01`}T00:00:00+03:00`);
    return p;
  }, [q, flag, period, today]);
  const load = useCallback(async (append = false) => {
    const n = ++seq.current; setLoading(true);
    const j = await fetch(`/api/visits?${params(append ? rows.length : 0)}`).then(r => r.ok ? r.json() : null).catch(() => null);
    if (n !== seq.current) return; setLoading(false);
    if (!j) { toast("تعذر تحميل الزيارات", "error"); return; }
    setRows(r => append ? [...r, ...j.visits] : j.visits); setMore(j.visits.length === PAGE);
  }, [params, rows.length, toast]);
  const loadSide = useCallback(() => {
    fetch("/api/my/visit-stats").then(r => r.ok ? r.json() : null).then(j => j && setStats(j)).catch(() => {});
    fetch("/api/my/followups").then(r => r.ok ? r.json() : null).then(j => j && setFu(j.followups)).catch(() => {});
  }, []);
  useEffect(() => { loadSide(); }, [loadSide]);
  // search waits for typing to stop; chips apply at once
  useEffect(() => { const t = setTimeout(() => void load(), q ? 350 : 0); return () => clearTimeout(t); }, [q, flag, period]); // eslint-disable-line react-hooks/exhaustive-deps

  const shown = rows.some(v => v.id === initialVisit);
  useEffect(() => { if (shown) document.getElementById(`v-${initialVisit}`)?.scrollIntoView({ block: "center" }); }, [shown, initialVisit]);
  const groups = useMemo(() => { const m = new Map<string, V[]>(); for (const v of rows) m.set(v.day, [...(m.get(v.day) || []), v]); return [...m.entries()]; }, [rows]);
  const overdue = fu.filter(f => f.due < today).length, dueNow = fu.filter(f => f.due <= today).length;
  const refresh = () => { void load(); loadSide(); };

  async function saveEdit() {
    if (!edit) return;
    if (edit.notes.trim().length < 10) { toast("يجب ألا تقل الملاحظات عن 10 أحرف", "error"); return; }
    const r = await fetch(`/api/visits/${edit.v.id}`, { method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify({ notes: edit.notes, status: edit.status, follow_up_at: edit.follow, ...(edit.clinic !== clinicOf(edit.v) ? { clinicId: edit.clinic } : {}) }) });
    const j = await r.json().catch(() => null);
    if (!r.ok) { toast(j?.error || "تعذر الحفظ", "error"); return; }
    toast("تم الحفظ", "success"); setEdit(null); refresh();
  }
  async function upload(id: string, file: File) {
    const fd = new FormData(); fd.append("file", file);
    const r = await fetch(`/api/visits/${id}/attachments`, { method: "POST", body: fd });
    toast(r.ok ? "تم الرفع" : "تعذر الرفع", r.ok ? "success" : "error"); if (r.ok) void load();
  }

  const card = (v: V) => {
    const samples = v.items.filter(i => i.kind === "sample"), orders = v.items.filter(i => i.kind === "order");
    const best = v.presented.find(p => p.reaction === "interested")?.product_id || v.presented[0]?.product_id || "";
    const isOpen = open === v.id, editable = canEditVisit({ isAdmin: false, userId: v.sales_rep_id, visit: v });
    // a visit that happened but recorded nothing (no product, sample, order, follow-up, and a short note)
    const noResult = isDoneStatus(v.status) && !v.presented.length && !v.items.length && !v.follow_up_at && v.notes.trim().length < 20;
    return <li key={v.id} id={`v-${v.id}`} className={`scroll-mt-24 rounded-[20px] bg-[var(--surface)] p-3.5 transition ${v.status === "cancelled" ? "opacity-75" : ""}`}>
      <button type="button" onClick={() => setOpen(isOpen ? "" : v.id)} aria-expanded={isOpen} className="flex w-full items-start gap-3 text-right">
        <ClassMark cls={v.cls} />
        <span className="min-w-0 flex-1">
          <span className="flex items-baseline gap-2"><b className="truncate text-[15px] font-medium text-[var(--ink)]" dir="auto">{v.doctor_name}</b><span className="mr-auto shrink-0 text-[11.5px] tabular-nums text-[var(--muted)]">{time(v.visited_at)}</span></span>
          <span className="block truncate text-[12px] text-[var(--muted)]" dir="auto">{[v.clinic_name, v.city].filter(Boolean).join(" · ")}</span>
          <span className="mt-1.5 flex flex-wrap gap-1">
            {!isDoneStatus(v.status) && <Pill tone={v.status === "cancelled" ? "bad" : "warn"}>{visitStatusLabel(v.status)}</Pill>}
            {noResult && <Pill tone="warn"><Icon name="warn" size={12} />بحاجة إلى إكمال</Pill>}
            {v.presented.map(p => <Pill key={p.product_id} tone={RX[p.reaction] || "mute"}><span dir="auto">{p.product_name} · {REACTION_LABELS[p.reaction] || p.reaction}</span></Pill>)}
            {samples.length > 0 && <Pill tone="mute"><Icon name="samples" size={12} />{samples.reduce((s, i) => s + i.quantity, 0)} عينة</Pill>}
            {orders.length > 0 && <Pill tone="ok"><Icon name="receipt" size={12} />طلب {orders.map(o => `${o.product_name} ×${o.quantity}`).join("، ")}</Pill>}
            {v.follow_up_open && v.follow_up_at && <Pill tone={v.follow_up_at < today ? "bad" : "mute"}><Icon name="repeat" size={12} />متابعة {dm(v.follow_up_at)}</Pill>}
          </span>
          {v.notes && <span className={`mt-1.5 block whitespace-pre-line text-[13px] leading-6 text-[var(--ink-soft)] ${isOpen ? "" : "line-clamp-2"}`} dir="auto">{v.notes}</span>}
        </span>
      </button>
      {isOpen && <div className="es-pop mt-3 space-y-2 pt-1">
        {v.follow_up_open && v.follow_up_at ? <ul><FollowupRow f={{ id: v.id, source: "visit", due: v.follow_up_at, note: v.follow_up_note || "متابعة هذه الزيارة" }} today={today} onChanged={refresh} /></ul>
          : v.follow_up_note ? <p className="flex items-start gap-2 rounded-2xl bg-[var(--surface-2)] px-3 py-2 text-[12.5px] text-[var(--ink-soft)]" dir="auto"><Icon name="repeat" size={14} className="mt-1 shrink-0" />{v.follow_up_note}</p> : null}
        {noResult && editable && <button type="button" onClick={() => setEdit({ v, notes: v.notes, status: v.status, follow: v.follow_up_at || "", clinic: clinicOf(v) })} className="flex w-full items-center gap-2 rounded-2xl bg-[color-mix(in_oklab,var(--warn)_14%,var(--surface))] px-3 py-2.5 text-right text-[13px] font-medium text-[var(--warn)]"><Icon name="warn" size={16} className="shrink-0" />أكمل الزيارة: اكتب ما حدث أو أضف متابعة</button>}
        {v.attachments.length > 0 && <div className="flex flex-wrap gap-1.5">{v.attachments.map(a => <button key={a.id} type="button" onClick={() => void saveUrl(`/api/visits/${v.id}/attachments/${a.id}`, a.file_name).catch(() => {})} className="inline-flex min-h-11 items-center gap-1.5 rounded-xl bg-[var(--surface-2)] px-3 text-[12.5px] font-medium text-[var(--ink)] hover:bg-[var(--surface-3)]"><Icon name="file" size={14} />{a.file_name}</button>)}</div>}
        <div className="grid grid-cols-2 gap-2 sm:flex sm:flex-wrap">
          <Link href={`/visits/new?doctorId=${v.doctor_id}${best ? `&productId=${best}` : ""}`} className="es-btn-accent">زيارة جديدة</Link>
          <Link href={`/doctors/${v.doctor_id}`} className="es-btn-soft">صفحة الطبيب</Link>
          {editable && <button type="button" onClick={() => setEdit({ v, notes: v.notes, status: v.status, follow: v.follow_up_at || "", clinic: clinicOf(v) })} className="es-btn-soft"><Icon name="pen" size={15} />تعديل</button>}
          <label className="es-btn-soft cursor-pointer"><Icon name="upload" size={15} />مرفق<input type="file" className="hidden" onChange={e => { const f = e.target.files?.[0]; if (f) void upload(v.id, f); e.target.value = ""; }} /></label>
        </div>
      </div>}
    </li>;
  };

  const resultPct = stats && stats.visits ? Math.round(stats.result / stats.visits * 100) : null;
  return <div className="space-y-4">
    <section className="es-card es-card-in">
      <Head className="mb-3" title="زياراتي" as="h1"><Link href="/visits/new" className="es-btn-accent"><Icon name="new-visit" size={17} />تسجيل زيارة</Link></Head>
      <div className="grid grid-cols-3 gap-3">
        <div className="min-w-0"><div className="text-[12px] text-[var(--muted)]">زيارات الشهر</div><div className="es-num es-num-md">{stats?.visits ?? "—"}</div>
          <div className="mt-1 truncate text-[11.5px] tabular-nums text-[var(--muted)]">اليوم {stats?.today ? (rows.filter(r => r.day === stats.today && isDoneStatus(r.status)).length) : "—"}</div></div>
        <div className="min-w-0"><div className="text-[12px] text-[var(--muted)]">لها نتيجة</div><div className="flex items-baseline"><span className="es-num es-num-md">{resultPct ?? "—"}</span>{resultPct !== null && <span className="es-unit">%</span>}</div>
          {stats && <button type="button" onClick={() => setFlag("noresult")} className="-mb-2 flex min-h-11 items-start pt-1 text-[12.5px] font-medium text-[var(--accent-text)]">{stats.visits - stats.result} بلا نتيجة</button>}</div>
        <button type="button" onClick={() => setShowFu(x => !x)} aria-expanded={showFu} className="min-w-0 text-right"><div className="text-[12px] text-[var(--muted)]">متابعات مفتوحة</div>
          <div className={`es-num es-num-md ${overdue ? "!text-[var(--danger)]" : ""}`}>{fu.length}</div>
          <div className="mt-1 truncate text-[11.5px] font-medium text-[var(--accent-text)]">{overdue ? `${overdue} متأخرة` : dueNow ? `${dueNow} اليوم` : showFu ? "إخفاء" : "عرض"}</div></button>
      </div>
    </section>

    {(showFu || overdue > 0) && fu.length > 0 && <section className="es-card">
      <Head className="mb-3" title="متابعاتك" as="h2"><span className="text-[12px] tabular-nums text-[var(--muted)]">{fu.length}</span></Head>
      <ul className="space-y-2">{(showFu ? fu : fu.filter(f => f.due < today)).map(f => <FollowupRow key={f.source + f.id} f={f} today={today} onChanged={refresh} showDoctor />)}</ul>
    </section>}

    <OwedClinicDoctors />

    <div className="sticky top-2 z-10 space-y-2.5 rounded-[22px] bg-[color-mix(in_oklab,var(--surface)_94%,transparent)] p-3 backdrop-blur">
      <div className="relative"><Icon name="search" size={17} className="pointer-events-none absolute right-3.5 top-1/2 -translate-y-1/2 text-[var(--muted)]" />
        <input type="search" value={q} onChange={e => setQ(e.target.value)} placeholder="طبيب أو عيادة أو كلمة في الملاحظات" aria-label="بحث في الزيارات" className={`${FIELD} !pr-10`} /></div>
      {/* two separate groups: the period (one always on) and the visit status */}
      <div role="group" aria-label="الفترة" className="es-tabs">
        {PERIODS.map(([k, l]) => <button key={k} type="button" aria-pressed={period === k} onClick={() => setPeriod(k)} className="es-tabpill !h-11 !bg-[var(--surface-2)] aria-pressed:!bg-[var(--accent)] aria-pressed:!text-[var(--accent-ink)]">{l}</button>)}
      </div>
      <div role="group" aria-label="الحالة" className="es-tabs border-t border-[var(--border)] pt-2.5">
        {FLAGS.map(([k, l]) => <button key={k || "all"} type="button" aria-pressed={flag === k} onClick={() => setFlag(k)} className="es-tabpill !h-11 !bg-[var(--surface-2)] aria-pressed:!bg-[var(--surface-3)]">{l}</button>)}
      </div>
    </div>

    {loading && !rows.length ? <div className="space-y-2">{[0, 1, 2].map(i => <div key={i} className="es-shimmer h-24 rounded-[20px]" />)}</div>
      : !rows.length ? <div className="es-card"><Empty title="لا توجد زيارات"><Link href="/visits/new" className="es-btn-accent">تسجيل زيارة</Link></Empty></div>
      : groups.map(([day, vs]) => <section key={day}>
        <h3 className="mb-2 flex items-baseline gap-2 px-1 text-[13px] font-semibold text-[var(--ink)]">{dayTitle(day, today)}<span className="text-[11.5px] font-normal text-[var(--muted)]">{vs.filter(v => isDoneStatus(v.status)).length} زيارة</span></h3>
        <ul className="grid gap-2 md:grid-cols-2 md:items-start">{vs.map(card)}</ul>
      </section>)}
    {more && <button type="button" disabled={loading} onClick={() => void load(true)} className="es-btn-soft w-full !bg-[var(--surface)]">{loading ? "جارٍ التحميل…" : "زيارات أقدم"}</button>}

    {edit && <div className="fixed inset-0 z-[60] flex items-end justify-center bg-[color-mix(in_oklab,var(--ink)_35%,transparent)] sm:items-center" onClick={() => setEdit(null)}>
      <div role="dialog" aria-modal="true" aria-label="تعديل الزيارة" onClick={e => e.stopPropagation()} className="w-full max-w-lg space-y-3 rounded-t-[26px] bg-[var(--surface)] p-5 sm:rounded-[26px]">
        <b className="es-card-title block" dir="auto">{edit.v.doctor_name}</b>
        <div className="flex gap-1.5">{[["completed", "تمت"], ["postponed", "تأجلت"], ["cancelled", "أُلغيت"]].map(([k, l]) => <button key={k} type="button" aria-pressed={edit.status === k} onClick={() => setEdit({ ...edit, status: k })} className={`min-h-10 flex-1 rounded-xl text-sm font-medium ${edit.status === k ? "bg-[var(--accent)] text-[var(--accent-ink)]" : "bg-[var(--surface-2)] text-[var(--ink-soft)]"}`}>{l}</button>)}</div>
        {edit.v.doctor_clinics && <label className="flex items-center gap-2 text-sm font-medium text-[var(--ink-soft)]">العيادة<select value={edit.clinic} onChange={e => setEdit({ ...edit, clinic: e.target.value })} className={`${FIELD} flex-1`}>
          {edit.v.doctor_clinics.map(c => <option key={c.id} value={c.id}>{[c.name, c.city].filter(Boolean).join(" · ")}</option>)}</select></label>}
        <textarea value={edit.notes} onChange={e => setEdit({ ...edit, notes: e.target.value })} rows={5} aria-label="الملاحظات" className={`${AREA} !text-[15px]`} dir="auto" />
        <label className="flex items-center gap-2 text-sm font-medium text-[var(--ink-soft)]">المتابعة<input type="date" value={edit.follow} min={today} onChange={e => setEdit({ ...edit, follow: e.target.value })} className={`${FIELD} !h-10 flex-1`} />
          {edit.follow && <button type="button" aria-label="إزالة المتابعة" onClick={() => setEdit({ ...edit, follow: "" })} className="es-iconbtn es-iconbtn-sm"><Icon name="x" size={15} /></button>}</label>
        <div className="flex gap-2"><button type="button" onClick={() => void saveEdit()} className="es-btn-accent flex-1">حفظ</button><button type="button" onClick={() => setEdit(null)} className="es-btn-soft">إلغاء</button></div>
      </div>
    </div>}
  </div>;
}
