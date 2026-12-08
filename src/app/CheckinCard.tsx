"use client";
import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { L } from "@/lib/fmt";
import { Icon } from "@/components/Icon";
import { useToast } from "@/components/Toast";
import { FIELD, TONE } from "@/components/ui";
import { classifyOfflineResponse, rejectionReason, SESSION_EXPIRED, type FailedVisit, type QueuedVisit } from "@/lib/idempotency-queue";
import { dropFailedCheckin, dropQueuedCheckin, failedCheckins, postCheckin, queueCheckin, queuedCheckins, syncCheckins } from "@/lib/checkin-sync";

type Doc = { id: string; name: string; clinic_name: string | null };
type PlanDoc = { doctor_id: string; doctor_name: string; clinic_name: string | null; done: boolean };
type ServerCheckin = { id: string; doctor_id: string; doctor_name: string; clinic_name: string; checked_in_at: string; lat: number | null };
/** One row of «بانتظار الإكمال»: sent (on the server) or still on the phone. */
type Row = { key: string; doctor_id: string; doctor: string; clinic: string; at: string; gps: boolean; sent: boolean; id?: string };
type Pos = { lat: number; lng: number; accuracy_m: number } | null;

const hm = (iso: string) => new Intl.DateTimeFormat(L, { hour: "numeric", minute: "2-digit", timeZone: "Asia/Riyadh" }).format(new Date(iso));
const position = () => new Promise<Pos>(resolve => {
  if (!navigator.geolocation) return resolve(null);
  navigator.geolocation.getCurrentPosition(p => resolve({ lat: p.coords.latitude, lng: p.coords.longitude, accuracy_m: p.coords.accuracy }), () => resolve(null), { enableHighAccuracy: true, timeout: 10000, maximumAge: 30000 });
});

/** «تسجيل حضور»: one tap at the clinic records the time and location; the visit is completed later the same day. Works offline. */
export default function CheckinCard({ plan }: { plan: PlanDoc[] }) {
  const toast = useToast();
  const [server, setServer] = useState<ServerCheckin[]>([]);
  const [queued, setQueued] = useState<QueuedVisit[]>([]);
  const [failed, setFailed] = useState<FailedVisit[]>([]);
  const [doctors, setDoctors] = useState<Doc[]>([]);
  const [open, setOpen] = useState(false); const [q, setQ] = useState(""); const [busy, setBusy] = useState("");
  const [pos, setPos] = useState<Pos | "wait">("wait");
  const posRef = useRef<Promise<Pos>>(Promise.resolve(null));

  const refresh = useCallback(async () => {
    setQueued(queuedCheckins()); setFailed(failedCheckins());
    const j = await fetch("/api/visits/checkins", { cache: "no-store" }).then(r => r.ok ? r.json() : null).catch(() => null);
    if (j) setServer(j.checkins);
  }, []);
  const sync = useCallback(async () => {
    const r = await syncCheckins().catch(() => null);
    if (r?.synced) toast(`أُرسل ${r.synced} حضور محفوظ على الجهاز`, "success");
    if (r?.failed) toast(`تعذر إرسال ${r.failed} حضور — راجع القائمة`, "error");
    await refresh();
  }, [refresh, toast]);
  useEffect(() => {
    void sync();
    fetch("/api/doctors?limit=2000").then(r => r.ok ? r.json() : null).then(j => j && setDoctors(j.doctors)).catch(() => {});
    const on = () => { void sync(); };
    window.addEventListener("online", on); return () => window.removeEventListener("online", on);
  }, [sync]);

  const rows: Row[] = useMemo(() => [
    ...server.map(c => ({ key: c.id, id: c.id, doctor_id: c.doctor_id, doctor: c.doctor_name, clinic: c.clinic_name, at: c.checked_in_at, gps: c.lat !== null, sent: true })),
    ...queued.filter(x => !server.some(c => c.doctor_id === x.payload.doctorId)).map(x => ({ key: String(x.payload.clientKey), doctor_id: String(x.payload.doctorId), doctor: x.doctor || "طبيب", clinic: "", at: x.at, gps: x.payload.lat !== undefined, sent: false })),
  ].sort((a, b) => a.at.localeCompare(b.at)), [server, queued]);
  const atDoctor = useMemo(() => new Map(rows.map(r => [r.doctor_id, r.at])), [rows]);

  const planIds = new Set(plan.map(p => p.doctor_id));
  const s = q.trim().toLowerCase();
  const fromPlan: Doc[] = plan.filter(p => !p.done).map(p => ({ id: p.doctor_id, name: p.doctor_name, clinic_name: p.clinic_name }));
  const list = s ? [...fromPlan, ...doctors.filter(d => !planIds.has(d.id))].filter(d => `${d.name} ${d.clinic_name || ""}`.toLowerCase().includes(s)).slice(0, 30) : fromPlan;

  function start() {
    setOpen(true); setQ(""); setPos("wait");
    posRef.current = position(); void posRef.current.then(setPos);
  }
  async function pick(d: Doc) {
    if (busy) return;
    const already = atDoctor.get(d.id);
    if (already) { toast(`حضورك عند ${d.name} مسجل الساعة ${hm(already)}`, "info"); setOpen(false); return; }
    const at = new Date(), clientKey = crypto.randomUUID();
    setBusy(d.id);
    const p = await posRef.current;
    const payload = { doctorId: d.id, clientKey, ...(p || {}) };
    try {
      const r = await postCheckin({ ...payload, checkedInAt: at.toISOString() });
      const c = classifyOfflineResponse(r.status, r.redirected);
      if (c === "success") toast(`سُجّل حضورك عند ${d.name}`, "success");
      else if (c === "quarantine") toast(rejectionReason(r.status, r.body), "error");
      else if (c === "auth") toast(SESSION_EXPIRED, "error");
      else throw new Error("retry");
    } catch {
      queueCheckin(payload, at, d.name);
      toast("لا يوجد اتصال — حُفظ الحضور على الجهاز وسيُرسل تلقائيًا", "info");
    }
    setBusy(""); setOpen(false); void refresh();
  }
  async function remove(r: Row) {
    if (!confirm(`حذف حضور ${r.doctor}؟`)) return;
    if (!r.sent) { dropQueuedCheckin(r.key); void refresh(); return; }
    const res = await fetch(`/api/visits/checkins/${r.id}`, { method: "DELETE" }).catch(() => null);
    if (!res?.ok) toast("تعذر حذف الحضور", "error");
    void refresh();
  }

  return <section className="es-card es-card-in space-y-3" aria-labelledby="checkin-h">
    <button type="button" onClick={start} className="es-btn-accent min-h-16 w-full !text-lg"><Icon name="map" size={20} /><span id="checkin-h">تسجيل حضور</span></button>
    {rows.length > 0 && <div>
      <h2 className="es-card-title mb-2">زيارات بانتظار الإكمال <span className="text-[var(--muted)]">({rows.length})</span></h2>
      <ul className="space-y-1.5">{rows.map(r => <li key={r.key} className="flex items-center gap-2.5 rounded-2xl bg-[var(--surface-2)] p-2.5">
        <div className="min-w-0 flex-1">
          <b className="block truncate text-sm font-medium text-[var(--ink)]" dir="auto">{r.doctor}</b>
          <span className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11.5px] text-[var(--muted)]">
            <span className="tabular-nums">حضور {hm(r.at)}</span>
            {r.sent ? <span className="inline-flex items-center gap-0.5 text-[var(--accent-text)]"><Icon name="check" size={12} />أُرسل</span>
              : <span className="font-medium text-[var(--warn)]">محفوظ على الجهاز — يُرسل عند عودة الاتصال</span>}
            {!r.gps && <span>دون موقع</span>}
          </span>
        </div>
        <button type="button" onClick={() => void remove(r)} aria-label={`حذف حضور ${r.doctor}`} className="es-iconbtn es-iconbtn-sm"><Icon name="trash" size={15} /></button>
        <Link href={`/visits/new?doctorId=${r.doctor_id}`} className="shrink-0 rounded-xl bg-[var(--accent)] px-4 py-2.5 text-[13px] font-semibold text-[var(--accent-ink)]">أكمل</Link>
      </li>)}</ul>
    </div>}
    {failed.length > 0 && <ul role="alert" className="space-y-1.5">{failed.map((f, i) => <li key={`${f.at}-${i}`} className={`flex items-center gap-2 rounded-2xl p-2.5 text-xs ${TONE.bad}`}>
      <span className="min-w-0 flex-1">تعذر إرسال حضور <b dir="auto">{f.doctor}</b> ({hm(f.at)}): {f.reason}</span>
      <button type="button" onClick={() => { dropFailedCheckin(i); setFailed(failedCheckins()); }} className="shrink-0 rounded-lg bg-[var(--surface)] px-2.5 py-1 font-medium text-[var(--ink)]">إخفاء</button></li>)}</ul>}

    {open && createPortal(<div dir="rtl" className="fixed inset-0 z-[70] flex items-end justify-center bg-[color-mix(in_oklab,var(--ink)_40%,transparent)] sm:items-center" onClick={() => !busy && setOpen(false)}>
      <div role="dialog" aria-modal="true" aria-label="تسجيل حضور" onClick={e => e.stopPropagation()} className="flex max-h-[85dvh] w-full max-w-lg flex-col rounded-t-[28px] bg-[var(--surface)] p-4 sm:rounded-[28px]">
        <div className="mb-3 flex items-center justify-between gap-2"><h2 className="text-lg font-semibold text-[var(--ink)]">عند أي طبيب أنت؟</h2>
          <button type="button" onClick={() => setOpen(false)} disabled={!!busy} aria-label="إغلاق" className="es-iconbtn"><Icon name="x" size={17} /></button></div>
        <div className={`mb-3 flex items-center gap-2 rounded-2xl px-3 py-2 text-xs font-medium ${pos === "wait" ? TONE.mute : pos ? TONE.ok : TONE.warn}`}>
          <Icon name={pos === "wait" ? "map" : pos ? "check" : "warn"} size={14} className="shrink-0" />
          {pos === "wait" ? "جارٍ تحديد موقعك…" : pos ? `تم تحديد موقعك · دقة ${Math.round(pos.accuracy_m)} م` : "تعذر تحديد الموقع — سيُسجَّل الحضور دون موقع"}
        </div>
        <label className="relative mb-3 block"><Icon name="search" size={17} className="pointer-events-none absolute right-3.5 top-1/2 -translate-y-1/2 text-[var(--muted)]" />
          <input value={q} onChange={e => setQ(e.target.value)} placeholder="ابحث باسم الطبيب أو العيادة" aria-label="بحث عن طبيب" className={`${FIELD} !min-h-12 !pr-10 !text-base`} /></label>
        {!s && fromPlan.length > 0 && <p className="mb-1.5 text-xs font-medium text-[var(--muted)]">من خطة اليوم</p>}
        <ul className="-mx-1 flex-1 space-y-1 overflow-y-auto px-1">{list.map(d => { const at = atDoctor.get(d.id);
          return <li key={d.id}><button type="button" onClick={() => void pick(d)} disabled={!!busy} className="flex min-h-14 w-full items-center gap-3 rounded-2xl bg-[var(--surface-2)] px-3 text-right transition hover:bg-[var(--surface-3)] disabled:opacity-60">
            <span className="min-w-0 flex-1"><b className="block truncate text-sm font-medium text-[var(--ink)]" dir="auto">{d.name}</b><span className="block truncate text-[11.5px] text-[var(--muted)]" dir="auto">{d.clinic_name}</span></span>
            {busy === d.id ? <span className="shrink-0 text-xs font-medium text-[var(--accent-text)]">جارٍ التسجيل…</span>
              : at ? <span className="shrink-0 text-[11px] text-[var(--muted)]">حضور {hm(at)}</span> : <Icon name="chevron-left" size={16} className="shrink-0 text-[var(--muted)]" />}
          </button></li>; })}
          {!list.length && <li className="rounded-2xl bg-[var(--surface-2)] p-4 text-center text-sm text-[var(--muted)]">{s ? "لا توجد نتائج" : "ابحث عن الطبيب بالاسم أو العيادة"}</li>}
        </ul>
      </div>
    </div>, document.body)}
  </section>;
}
