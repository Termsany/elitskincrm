"use client";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { L } from "@/lib/fmt";
import { Icon } from "@/components/Icon";
import { useToast } from "@/components/Toast";
import { FIELD, TONE } from "@/components/ui";
import { classifyOfflineResponse, itemId, rejectionReason, SESSION_EXPIRED, SESSION_MOVED } from "@/lib/idempotency-queue";
import { checkinQueueState, claimUnknownCheckin, dropFailedCheckin, dropQueuedCheckin, dropUnknownCheckin, postCheckin, queueCheckin, syncCheckins } from "@/lib/checkin-sync";
import { onOfflineChange, storageFailureText, unreadableCopies, type StoreFailure } from "@/lib/offline-store";
import type { QueueState } from "@/lib/offline-sync";
import type { Waiting } from "@/lib/rep-home";

type Doc = { id: string; name: string; clinic_name: string | null };
type PlanDoc = { doctor_id: string; doctor_name: string; clinic_name: string | null; done: boolean };
type ServerCheckin = { id: string; doctor_id: string; doctor_name: string; clinic_name: string; checked_in_at: string; lat: number | null };
/** A check-in waiting for its visit: sent (on the server) or still on the phone. */
export type CheckinRow = Waiting & { gps: boolean; sent: boolean; id?: string };
type Pos = { lat: number; lng: number; accuracy_m: number } | null;
/** A check-in the device could not keep: it lives in this page only, with its time and key, until a retry succeeds. */
type Unsaved = { doctor: Doc; payload: { doctorId: string; clientKey: string; lat?: number; lng?: number; accuracy_m?: number }; at: Date; reason: StoreFailure };
const EMPTY: QueueState = { mine: [], unknown: [], others: [], failed: [], storage: null };

export const hm = (iso: string) => new Intl.DateTimeFormat(L, { hour: "numeric", minute: "2-digit", timeZone: "Asia/Riyadh" }).format(new Date(iso));
const position = () => new Promise<Pos>(resolve => {
  if (!navigator.geolocation) return resolve(null);
  navigator.geolocation.getCurrentPosition(p => resolve({ lat: p.coords.latitude, lng: p.coords.longitude, accuracy_m: p.coords.accuracy }), () => resolve(null), { enableHighAccuracy: true, timeout: 10000, maximumAge: 30000 });
});

/**
 * «تسجيل حضور»: one tap at the clinic records the time and location; the visit is completed later the same day. Works offline:
 * a check-in without internet waits on the phone (lib/checkin-sync) and is sent when it is back.
 * Returns the open check-ins, a direct check-in for a known doctor, the doctor picker («طبيب آخر») and the failed sends.
 */
export function useCheckins(plan: PlanDoc[]) {
  const toast = useToast();
  const [server, setServer] = useState<ServerCheckin[]>([]);
  const [local, setLocal] = useState<QueueState>(EMPTY);
  const [unsaved, setUnsaved] = useState<Unsaved[]>([]);
  const [unreadable, setUnreadable] = useState(0);
  const queued = local.mine, failed = local.failed;
  const [doctors, setDoctors] = useState<Doc[] | null>(null);
  const [open, setOpen] = useState(false); const [q, setQ] = useState(""); const [busy, setBusy] = useState("");
  const [pos, setPos] = useState<Pos | "wait">("wait");
  const posRef = useRef<Promise<Pos>>(Promise.resolve(null));

  const readLocal = useCallback(() => { setLocal(checkinQueueState()); setUnreadable(unreadableCopies().length); }, []);
  const refresh = useCallback(async () => {
    readLocal();
    const j = await fetch("/api/visits/checkins", { cache: "no-store" }).then(r => r.ok ? r.json() : null).catch(() => null);
    if (j) setServer(j.checkins);
  }, [readLocal]);
  const sync = useCallback(async () => {
    const r = await syncCheckins().catch(() => null);
    if (r?.synced) toast(`أُرسل ${r.synced} حضور محفوظ على الجهاز`, "success");
    if (r?.failed) toast(`تعذر إرسال ${r.failed} حضور — راجع القائمة`, "error");
    if (r?.stopped === "account") toast(SESSION_MOVED, "error");
    await refresh();
  }, [refresh, toast]);
  useEffect(() => {
    void sync();
    const on = () => { void sync(); };
    window.addEventListener("online", on);
    const off = onOfflineChange(readLocal); // another tab saved, sent or deleted a check-in
    return () => { window.removeEventListener("online", on); off(); };
  }, [sync, readLocal]);
  // a check-in the device could not keep exists only in this page: warn before it is closed
  useEffect(() => {
    if (!unsaved.length) return;
    const warn = (e: BeforeUnloadEvent) => { e.preventDefault(); };
    window.addEventListener("beforeunload", warn); return () => window.removeEventListener("beforeunload", warn);
  }, [unsaved.length]);

  const rows: CheckinRow[] = useMemo(() => [
    ...server.map(c => ({ key: c.id, id: c.id, doctor_id: c.doctor_id, doctor: c.doctor_name, at: c.checked_in_at, gps: c.lat !== null, sent: true })),
    ...queued.filter(x => !server.some(c => c.doctor_id === x.payload.doctorId)).map(x => ({ key: String(x.payload.clientKey), doctor_id: String(x.payload.doctorId), doctor: x.doctor || "طبيب", at: x.at, gps: x.payload.lat !== undefined, sent: false })),
  ].sort((a, b) => a.at.localeCompare(b.at)), [server, queued]);
  const atDoctor = useMemo(() => new Map(rows.map(r => [r.doctor_id, r.at])), [rows]);

  async function pick(d: Doc) {
    if (busy) return;
    const already = atDoctor.get(d.id);
    if (already) { toast(`حضورك عند ${d.name} مسجل الساعة ${hm(already)}`, "info"); setOpen(false); return; }
    const at = new Date(), clientKey = crypto.randomUUID();
    setBusy(d.id);
    const p = await posRef.current;
    await record(d, { doctorId: d.id, clientKey, ...(p || {}) }, at);
    setBusy(""); setOpen(false); void refresh();
  }
  /** Sends the check-in; with no connection keeps it on the device. Says «حُفظ» only when the device really kept it. */
  async function record(d: Doc, payload: Unsaved["payload"], at: Date) {
    const settle = () => setUnsaved(u => u.filter(x => x.payload.clientKey !== payload.clientKey));
    try {
      const r = await postCheckin({ ...payload, checkedInAt: at.toISOString() });
      const c = classifyOfflineResponse(r.status, r.redirected, r.body);
      if (c === "retry") throw new Error("retry");
      settle();
      if (c === "success") toast(`سُجّل حضورك عند ${d.name}`, "success");
      else if (c === "quarantine") toast(rejectionReason(r.status, r.body), "error");
      else toast(c === "account" ? SESSION_MOVED : SESSION_EXPIRED, "error");
    } catch {
      const saved = await queueCheckin(payload, at, d.name);
      if (saved.ok) { settle(); toast("لا يوجد اتصال — حُفظ الحضور على الجهاز وسيُرسل تلقائيًا", "info"); }
      else {
        setUnsaved(u => [...u.filter(x => x.payload.clientKey !== payload.clientKey), { doctor: d, payload, at, reason: saved.reason }]);
        toast(`لم يُحفظ الحضور: لا يوجد اتصال، و${storageFailureText(saved.reason)}`, "error");
      }
    }
  }
  /** Same check-in again — same time, same key — first to the server, then to the device. */
  async function retryUnsaved(u: Unsaved) {
    if (busy) return;
    setBusy(u.doctor.id);
    await record(u.doctor, u.payload, u.at);
    setBusy(""); void refresh();
  }
  /** Check in at a doctor from today's plan without the picker (the location is taken now). */
  function checkIn(d: Doc) {
    if (busy) return;
    posRef.current = position();
    void pick(d);
  }
  function openPicker() {
    setOpen(true); setQ(""); setPos("wait");
    posRef.current = position(); void posRef.current.then(setPos);
    if (!doctors) fetch("/api/doctors?limit=2000").then(r => r.ok ? r.json() : null).then(j => j && setDoctors(j.doctors)).catch(() => {});
  }
  async function remove(r: CheckinRow) {
    if (!confirm(`حذف حضور ${r.doctor}؟`)) return;
    if (!r.sent) { const w = await dropQueuedCheckin(r.key); if (!w.ok) toast(`تعذر الحذف: ${storageFailureText(w.reason)}`, "error"); void refresh(); return; }
    const res = await fetch(`/api/visits/checkins/${r.id}`, { method: "DELETE" }).catch(() => null);
    if (!res?.ok) toast("تعذر حذف الحضور", "error");
    void refresh();
  }

  const planIds = new Set(plan.map(p => p.doctor_id));
  const s = q.trim().toLowerCase();
  const fromPlan: Doc[] = plan.filter(p => !p.done).map(p => ({ id: p.doctor_id, name: p.doctor_name, clinic_name: p.clinic_name }));
  const list = s ? [...fromPlan, ...(doctors || []).filter(d => !planIds.has(d.id))].filter(d => `${d.name} ${d.clinic_name || ""}`.toLowerCase().includes(s)).slice(0, 30) : fromPlan;

  const act = "min-h-9 shrink-0 rounded-lg bg-[var(--surface)] px-2.5 font-medium text-[var(--ink)]";
  const others = [...new Set(local.others.map(x => x.ownerName || "حساب آخر"))];
  const notices = unsaved.length + failed.length + local.unknown.length + local.others.length + unreadable + (local.storage ? 1 : 0);
  const failedList = notices > 0 && <ul role="alert" className="space-y-1.5">
    {unsaved.map(u => <li key={u.payload.clientKey} className={`flex items-center gap-2 rounded-2xl p-2.5 text-xs ${TONE.bad}`}>
      <span className="min-w-0 flex-1">حضورك عند <b dir="auto">{u.doctor.name}</b> ({hm(u.at.toISOString())}) <b>لم يُحفظ بعد</b>: لا يوجد اتصال، و{storageFailureText(u.reason)}. أبقِ هذه الصفحة مفتوحة ثم أعد المحاولة — يُحتفظ بالوقت نفسه.</span>
      <button type="button" disabled={!!busy} onClick={() => void retryUnsaved(u)} className={act}>إعادة المحاولة</button></li>)}
    {local.storage && <li className={`rounded-2xl p-2.5 text-xs ${TONE.bad}`}>تعذرت قراءة ما هو محفوظ على هذا الجهاز: {storageFailureText(local.storage)}. الحضور دون اتصال لن يُحفظ حتى يُحل ذلك.</li>}
    {failed.map(f => <li key={itemId(f)} className={`flex items-center gap-2 rounded-2xl p-2.5 text-xs ${TONE.bad}`}>
      <span className="min-w-0 flex-1">تعذر إرسال حضور <b dir="auto">{f.doctor}</b> ({hm(f.at)}): {f.reason}</span>
      <button type="button" onClick={() => { void dropFailedCheckin(itemId(f)).then(readLocal); }} className={act}>إخفاء</button></li>)}
    {local.unknown.map(x => <li key={itemId(x)} className={`flex flex-wrap items-center gap-2 rounded-2xl p-2.5 text-xs ${TONE.warn}`}>
      <span className="min-w-0 flex-1">حضور محفوظ على هذا الجهاز دون حساب معروف: <b dir="auto">{x.doctor || "طبيب"}</b> ({hm(x.at)}). لن يُرسل إلا إذا أكدت أنه لك.</span>
      <button type="button" onClick={() => { if (confirm("تأكيد أن هذا الحضور لك؟ سيُرسل باسم حسابك.")) void claimUnknownCheckin(itemId(x)).then(() => sync()); }} className={act}>هذا لي</button>
      <button type="button" onClick={() => { if (confirm("حذف هذا الحضور من الجهاز نهائيًا؟")) void dropUnknownCheckin(itemId(x)).then(readLocal); }} className="min-h-9 shrink-0 rounded-lg px-2.5 font-medium text-[var(--danger)]">حذف</button></li>)}
    {local.others.length > 0 && <li className={`rounded-2xl p-2.5 text-xs ${TONE.mute}`}>على هذا الجهاز {local.others.length} حضور غير مرسل يخص {others.join("، ")}. يبقى محفوظًا ويُرسل عند دخول صاحبه.</li>}
    {unreadable > 0 && <li className={`rounded-2xl p-2.5 text-xs ${TONE.warn}`}>على هذا الجهاز {unreadable} نسخة من بيانات محفوظة تعذرت قراءتها. لم تُحذف — أبلغ المدير قبل مسح بيانات المتصفح.</li>}
  </ul>;

  const picker = open && createPortal(<div dir="rtl" className="fixed inset-0 z-[70] flex items-end justify-center bg-[color-mix(in_oklab,var(--ink)_40%,transparent)] sm:items-center" onClick={() => !busy && setOpen(false)}>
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
        {!list.length && <li className="rounded-2xl bg-[var(--surface-2)] p-4 text-center text-sm text-[var(--muted)]">{s ? (doctors ? "لا توجد نتائج" : "جارٍ تحميل الأطباء…") : "ابحث عن الطبيب بالاسم أو العيادة"}</li>}
      </ul>
    </div>
  </div>, document.body);

  return { rows, busy, checkIn, openPicker, remove, picker, failedList };
}
