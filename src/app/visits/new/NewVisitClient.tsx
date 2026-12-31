"use client";
import { A_UNVISITED_DAYS } from "@/lib/owner-alerts-core";
import { NEXT_STEP, needsNextStep, nextStepError, OUTCOME_AR, type OutcomeId } from "@/lib/visit-outcome";
import { useState, useMemo, useEffect, useRef, useCallback } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { useToast } from "@/components/Toast";
import DetailingPresenter from "@/components/detailing/DetailingPresenter";
import type { DoctorClinic } from "@/lib/visit-clinic";
import type { DetailProduct, PresenterResult } from "@/components/detailing/types";
import { BrochureCover } from "@/components/detailing/BrochureViewer";
import { brochureUrl } from "@/components/detailing/pdf";
import { usePickDoctors } from "@/components/detailing/pick-doctors";
import ClinicHint from "./ClinicHint";
import { FollowupRow } from "@/components/FollowupRow";
import { UndoProvider, useUndo } from "@/components/UndoToast";
import VoiceNote from "./VoiceNote";
import EntryTabs from "./EntryTabs";
import CompetitorBox from "./CompetitorBox";
import { collectCompetitors, emptyCompetitorRow, type CompetitorRow } from "@/lib/competitors-core";
import type { CatalogOption } from "@/lib/competitors";
import { OBJECTIONS, POSITIVES, ruleInsights } from "@/lib/visit-insights-rules";

import { PURPOSE_LABELS, REACTION_LABELS, collectSampleItems, type Reaction, type SamplePurpose, type SampleRow } from "@/lib/visit-entry";
import { ensureIdempotencyKey, itemId, SESSION_EXPIRED, SESSION_MOVED } from "@/lib/idempotency-queue";
import { queuedCheckins, syncCheckins } from "@/lib/checkin-sync";
import { checkinWaiting, claimUnknownVisit, dropFailedVisit, dropUnknownVisit, queueVisit, retryFailedVisit, syncVisits, visitQueueState } from "@/lib/visit-sync";
import { onOfflineChange, probeStorage, storageFailureText, unreadableCopies, type StoreFailure } from "@/lib/offline-store";
import { currentAccount } from "@/lib/offline-account";
import type { QueueState } from "@/lib/offline-sync";
import { riyadhToday, addDays } from "@/lib/fmt";
import { isDoneStatus } from "@/lib/visit-workflow";
import { SAME_DAY_ERROR, sameRiyadhDay } from "@/lib/visit-same-day-rule";
import { Icon } from "@/components/Icon";
import { AREA, FIELD, Pill, TONE } from "@/components/ui";
import { VisitClinicDoctors } from "../ClinicDoctors";

type Doctor = { id:string; name:string; clinic_name:string; city:string; classification?: string|null; /** only when he works in more than one */ clinics?: DoctorClinic[]|null };
type Product = { id:string; name:string };
type Presented = { productId:string; reaction:Reaction };
/** An open check-in of today («تسجيل حضور»): the visit saved for this doctor takes its time and location. */
type Checkin = { doctor_id: string; doctor_name: string; clinic_name: string; at: string };
type AttachItem = { id:number; file:File; preview:string|null; progress:number; state:"ready"|"uploading"|"done"|"error"; error?:string };

const PRODUCT_DESC: Record<string, string> = {
  "ARCHE": "مقوي نمو الشعر — شيتوزان طبي",
  "DERMOMINE": "طقم الزراعة الدقيقة — t-lab",
  "GRO": "GRO — نمو الشعر",
  "SPECTRA LAB": "SPECTRA LAB",
};
const MAX_FILES = 10;
const MAX_BYTES = 10 * 1024 * 1024;

const fuDate = (days: number) => addDays(riyadhToday(), days);

function ProductThumb({ id, name }: { id: string; name: string }) {
  const [failed, setFailed] = useState(false);
  if (failed) return <div className="flex h-full w-full items-center justify-center bg-[var(--surface-2)] text-lg font-semibold text-[var(--ink)]">{name.slice(0, 2).toUpperCase()}</div>;
  // eslint-disable-next-line @next/next/no-img-element
  return <img src={`/api/products/${id}/image`} alt={name} loading="lazy" onError={() => setFailed(true)} className="h-full w-full object-cover" />;
}

async function prepareFile(file: File): Promise<File> {
  if (!file.type.startsWith("image/") || file.type === "image/gif") return file;
  try {
    const bitmap = await createImageBitmap(file);
    const scale = Math.min(1, 1600 / Math.max(bitmap.width, bitmap.height));
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(bitmap.width * scale));
    canvas.height = Math.max(1, Math.round(bitmap.height * scale));
    const context = canvas.getContext("2d");
    if (!context) return file;
    context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/jpeg", 0.8));
    if (!blob || (file.type === "image/jpeg" && blob.size >= file.size)) return file;
    return new File([blob], `${file.name.replace(/\.[^.]+$/, "") || "photo"}.jpg`, { type: "image/jpeg" });
  } catch {
    return file;
  }
}

function uploadWithProgress(visitId: string, file: File, onProgress: (percent: number) => void): Promise<{ ok: boolean; error?: string }> {
  return new Promise((resolve) => {
    const xhr = new XMLHttpRequest();
    xhr.open("POST", `/api/visits/${visitId}/attachments`);
    xhr.upload.onprogress = (event) => { if (event.lengthComputable) onProgress(Math.round((event.loaded / event.total) * 100)); };
    xhr.onload = () => {
      if (xhr.status >= 200 && xhr.status < 300) return resolve({ ok: true });
      let message = "تعذر رفع الملف";
      try { const body = JSON.parse(xhr.responseText); if (typeof body?.error === "string") message = body.error; } catch {}
      resolve({ ok: false, error: message });
    };
    xhr.onerror = () => resolve({ ok: false, error: "انقطع الاتصال أثناء الرفع" });
    const form = new FormData();
    form.append("file", file);
    xhr.send(form);
  });
}


type Props = Parameters<typeof VisitForm>[0];
/** The toast with «تراجع» (closing a follow-up with the visit) needs its provider around the form and the success screen. */
export default function NewVisitClient(props: Props) { return <UndoProvider><VisitForm {...props} /></UndoProvider>; }

function VisitForm({ doctors, products, myProductIds, role, competitorCatalog, checkins, initialDoctorId="", initialProductId="", initialPresented=[] }: { doctors: Doctor[]; products: Product[]; myProductIds: string[]; role: string; competitorCatalog: CatalogOption[]; checkins: Checkin[]; initialDoctorId?:string; initialProductId?:string; initialPresented?: Presented[] }) {const toast=useToast(); const undo=useUndo();
  const router = useRouter();
  const initialDoctor=doctors.find(d=>d.id===initialDoctorId);
  const [doctorId, setDoctorId] = useState(initialDoctor?.id||"");
  // the page saved for offline use has no doctor chosen: take it from the link (?doctorId=) on this device
  useEffect(() => {
    if (initialDoctorId) return;
    const id = new URLSearchParams(window.location.search).get("doctorId");
    if (id && doctors.some(d => d.id === id)) setDoctorId(id);
  }, [initialDoctorId, doctors]);
  const [q, setQ] = useState("");
  const [notes, setNotes] = useState(""); const [notesTouched, setNotesTouched] = useState(false);
  const [status, setStatus] = useState<Outcome["status"]>("completed"); const [outcome, setOutcome] = useState(""); const [closeFu, setCloseFu] = useState(true);
  const [presented, setPresented] = useState<Presented[]>(() => initialPresented.length ? initialPresented : initialProductId ? [{productId:initialProductId,reaction:"neutral"}] : []);
  const [catalog, setCatalog] = useState<DetailProduct[] | null>(null);
  const [presenting, setPresenting] = useState<string | null>(null);
  function presenterClosed(r: PresenterResult) {
    setPresenting(null);
    setPresented(prev => {
      const next = [...prev];
      for (const id of r.shown) {
        const i = next.findIndex(x => x.productId === id);
        const reaction = r.reactions[id];
        if (i >= 0) { if (reaction) next[i] = { ...next[i], reaction }; }
        else if (products.some(p => p.id === id)) next.push({ productId: id, reaction: reaction || "neutral" });
      }
      return next;
    });
  }
  const [more, setMore] = useState(false);
  const [compRows, setCompRows] = useState<CompetitorRow[]>([]); const [compOpen, setCompOpen] = useState(false);
  const compState = collectCompetitors(compRows);
  /** The «منافس» objection (a result tap or the notes) opens the competitor section with an empty row. */
  const openCompetitors = useCallback(() => { setMore(true); setCompOpen(true); setCompRows(r => r.length ? r : [emptyCompetitorRow()]); }, []);
  const [sampleRows, setSampleRows] = useState<SampleRow[]>([]);
  const [err, setErr] = useState<string|null>(null);
  const [loading, setLoading] = useState(false);
  const [gps, setGps]=useState<{lat:number; lng:number; accuracy_m:number}|null>(null);
  const [gpsStatus,setGpsStatus]=useState("لم يتم التقاط الموقع بعد");
  const [gpsLoading,setGpsLoading]=useState(false);
  const [followUpAt,setFollowUpAt]=useState(""); const [followUpNote,setFollowUpNote]=useState(""); const [fuLabel, setFuLabel] = useState("");
  const [local,setLocal]=useState<QueueState>({ mine: [], unknown: [], others: [], failed: [], storage: null });
  const offlineQueued=local.mine.length, failedVisits=local.failed;
  const [queueNote,setQueueNote]=useState<string|null>(null);
  // can this device keep a visit if the connection drops? told before the rep fills the form, not after
  const [deviceStorage,setDeviceStorage]=useState<StoreFailure|null>(null);
  const [unreadable,setUnreadable]=useState(0);
  // a visit the device could not keep stays in this form: same key, and the time of the first attempt
  const firstSaveAt=useRef<Date|null>(null);
  const [unsavedLocally,setUnsavedLocally]=useState(false);
  const [files, setFiles] = useState<AttachItem[]>([]);
  const [savedVisitId, setSavedVisitId] = useState<string|null>(null);
  const [done, setDone] = useState(false);
  const [clinicPick, setClinicPick] = useState("");
  // from «أطباء العيادة»: the next doctor of the clinic he is standing in, so the clinic is already known
  useEffect(() => { const c = new URLSearchParams(window.location.search).get("clinic"); if (c) setClinicPick(c); }, []);
  const [idempotencyKey] = useState(() => crypto.randomUUID());
  // check-ins made offline that are still on this phone count too: the server links them once they are sent (before the visit)
  const [localCheckins, setLocalCheckins] = useState<Checkin[]>([]);
  useEffect(() => { setLocalCheckins(queuedCheckins().map(x => ({ doctor_id: String(x.payload.doctorId), doctor_name: x.doctor || "", clinic_name: "", at: x.at }))); }, []);
  const allCheckins = useMemo(() => [...checkins, ...localCheckins], [checkins, localCheckins]);
  const fileCounter = useRef(0);
  const filesRef = useRef<AttachItem[]>([]);

  useEffect(() => { filesRef.current = files; }, [files]);
  useEffect(() => () => { filesRef.current.forEach((item) => { if (item.preview) URL.revokeObjectURL(item.preview); }); }, []);

  // Auto GPS on mount (with permission)
  useEffect(()=>{
    if(!navigator.geolocation) return;
    setGpsLoading(true);
    navigator.geolocation.getCurrentPosition((pos)=>{
      setGps({lat:pos.coords.latitude, lng:pos.coords.longitude, accuracy_m: pos.coords.accuracy});
      setGpsLoading(false);
    }, ()=>{ setGpsStatus("اضغط تحديث لتسجيل الموقع"); setGpsLoading(false); }, { enableHighAccuracy:true, timeout:8000, maximumAge:60000 });
  },[]);

  function captureGps(){
    if(!navigator.geolocation){ setGpsStatus("المتصفح لا يدعم GPS"); return; }
    setGpsLoading(true);
    navigator.geolocation.getCurrentPosition((pos)=>{
      setGps({lat:pos.coords.latitude, lng:pos.coords.longitude, accuracy_m: pos.coords.accuracy});
      setGpsLoading(false);
    }, (err)=> {setGpsStatus("فشل: " + err.message); setGpsLoading(false);}, { enableHighAccuracy:true, timeout:10000 });
  }

  const readLocal=useCallback(()=>{ setLocal(visitQueueState()); setUnreadable(unreadableCopies().length); },[]);
  const flushQueue=useCallback(async()=>{
    // check-ins go first (lib/visit-sync), and a visit waits while its check-in is still on the device
    const result=await syncVisits().catch(()=>null);
    readLocal();
    if(!result)return;
    const state=visitQueueState();
    setQueueNote(result.stopped==="auth"?SESSION_EXPIRED:result.stopped==="account"?SESSION_MOVED:result.held?"زيارة تنتظر وصول تسجيل حضورها إلى الخادم أولًا":null);
    if(result.synced)toast(`تمت مزامنة ${result.synced} زيارة`,"success");
    if(result.failed)toast(`تعذر رفع ${result.failed} زيارة — راجع القائمة أعلى الصفحة`,"error");
    if(result.stopped==="auth")toast(SESSION_EXPIRED,"error");
    if(result.stopped==="account")toast(SESSION_MOVED,"error");
    if(result.storage)toast(`تعذر تحديث قائمة الزيارات المحفوظة: ${storageFailureText(result.storage)}`,"error");
    if(result.synced>0&&!state.mine.length&&!state.failed.length&&!state.unknown.length){router.push("/visits");router.refresh();}
  },[router,toast,readLocal]);
  async function retryFailed(id:string){
    const w=await retryFailedVisit(id); readLocal();
    if(!w.ok){ toast(`تعذرت إعادة المحاولة: ${storageFailureText(w.reason)}`,"error"); return; }
    void flushQueue();
  }
  async function dropFailed(id:string){ const w=await dropFailedVisit(id); readLocal(); if(!w.ok)toast(`تعذر الحذف: ${storageFailureText(w.reason)}`,"error"); }
  useEffect(()=>{
    readLocal();
    const probe=probeStorage(); setDeviceStorage(probe.ok?null:probe.reason);
    if(navigator.onLine) void flushQueue();
    const onOnline=()=>{void flushQueue()};
    window.addEventListener("online",onOnline);
    const off=onOfflineChange(readLocal); // another tab saved, sent or deleted a visit
    return()=>{window.removeEventListener("online",onOnline);off();};
  },[flushQueue,readLocal]);
  // a visit neither the server nor the device has: warn before the page is closed
  useEffect(()=>{
    if(!unsavedLocally)return;
    const warn=(e:BeforeUnloadEvent)=>{e.preventDefault();};
    window.addEventListener("beforeunload",warn);return()=>window.removeEventListener("beforeunload",warn);
  },[unsavedLocally]);

  function togglePresented(productId: string) {
    setPresented((prev) => prev.some((x) => x.productId === productId) ? prev.filter((x) => x.productId !== productId) : [...prev, { productId, reaction: "neutral" }]);
    setSampleRows((prev) => prev.filter((x) => x.productId !== productId));
  }
  /** One tap records the product with the doctor's reaction; tapping the same reaction again removes the product. */
  function react(productId: string, reaction: Reaction) {
    const cur = presented.find(x => x.productId === productId);
    if (cur?.reaction === reaction) togglePresented(productId);
    else setPresented(prev => cur ? prev.map(x => x.productId === productId ? { ...x, reaction } : x) : [...prev, { productId, reaction }]);
  }
  function updateSample(productId: string, patch: Partial<SampleRow>) {
    setSampleRows((prev) => prev.some((x) => x.productId === productId)
      ? prev.map((x) => x.productId === productId ? { ...x, ...patch } : x)
      : [...prev, { productId, quantity: 1, purpose: "", ...patch }]);
  }

  async function addFiles(list: FileList | null) {
    if (!list || !list.length) return;
    const room = MAX_FILES - filesRef.current.length;
    if (room <= 0) { setErr(`الحد الأقصى ${MAX_FILES} ملفات`); return; }
    const picked = Array.from(list).slice(0, room);
    const prepared = await Promise.all(picked.map(prepareFile));
    const items: AttachItem[] = prepared.map((file) => {
      const tooBig = file.size > MAX_BYTES;
      return { id: ++fileCounter.current, file, preview: file.type.startsWith("image/") ? URL.createObjectURL(file) : null, progress: 0, state: tooBig ? "error" : "ready", error: tooBig ? "الملف أكبر من 10MB" : undefined };
    });
    setFiles((prev) => [...prev, ...items]);
  }
  function removeFile(id: number) {
    setFiles((prev) => { const hit = prev.find((x) => x.id === id); if (hit?.preview) URL.revokeObjectURL(hit.preview); return prev.filter((x) => x.id !== id); });
  }
  function patchFile(id: number, patch: Partial<AttachItem>) {
    setFiles((prev) => prev.map((x) => x.id === id ? { ...x, ...patch } : x));
  }

  async function uploadPending(visitId: string) {
    const pending = filesRef.current.filter((x) => x.state !== "done" && !(x.state === "error" && x.error === "الملف أكبر من 10MB"));
    let failed = filesRef.current.filter((x) => x.state === "error" && x.error === "الملف أكبر من 10MB").length;
    for (const item of pending) {
      patchFile(item.id, { state: "uploading", progress: 0, error: undefined });
      const result = await uploadWithProgress(visitId, item.file, (percent) => patchFile(item.id, { progress: percent }));
      if (result.ok) patchFile(item.id, { state: "done", progress: 100 });
      else { failed++; patchFile(item.id, { state: "error", error: result.error }); }
    }
    if (failed === 0) { setDone(true); return; }
    setMore(true);
    setErr(`تم حفظ الزيارة، لكن تعذر رفع ${failed} ملف. أعد المحاولة أو تابع دون الملفات.`);
  }

  const stepNeeded = status === "completed" && needsNextStep(outcome);
  const stepOwed = status === "completed" ? nextStepError(outcome, followUpAt, followUpNote) : null;
  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (loading) return;
    setErr(null);
    if (savedVisitId) { setLoading(true); try { await uploadPending(savedVisitId); } finally { setLoading(false); } return; }
    if (!doctorId) { setErr("اختر الطبيب والعيادة أولا"); return; }
    if (effNotes.trim().length < 10) { setErr("اختر نتيجة الزيارة من الأزرار، أو اكتب ملاحظة قصيرة (10 أحرف على الأقل)"); return; }
    if (repeatToday) { setErr(SAME_DAY_ERROR); return; }
    if (clinicOwed) { setErr("اختر العيادة التي تمت فيها الزيارة"); document.getElementById("visit-clinic")?.scrollIntoView({ behavior: "smooth", block: "center" }); return; }
    if (sampleState.error) { setErr(sampleState.error); return; }
    if (stepOwed) { setErr(stepOwed); document.getElementById("next-step")?.scrollIntoView({ behavior: "smooth", block: "center" }); return; }
    if (compState.error) { setMore(true); setCompOpen(true); setErr(compState.error); return; }
    setLoading(true);
    let payload: Record<string,unknown> = {
      doctorId, notes: effNotes, status,
      idempotencyKey,
      presentedProducts: presented,
      sampleItems: sampleState.items,
    };
    if(gps){ payload.lat=gps.lat; payload.lng=gps.lng; payload.accuracy_m=gps.accuracy_m; }
    if(clinicAt && !clinicAt.main) payload.clinicId=clinicAt.id;
    if(outcome) payload.outcome=outcome;
    if(followUpAt) payload.follow_up_at=followUpAt;
    if(followUpNote) payload.follow_up_note=followUpNote;
    if(compState.items.length) payload.competitors=compState.items;
    if(closeIds.length) payload.closeFollowups=closeIds;
    payload = ensureIdempotencyKey(payload, () => crypto.randomUUID());
    let responseReceived = false;
    let serverRejected = false;
    // the time of the first attempt is the visit's time, however many retries it takes
    const savedAt = firstSaveAt.current ?? (firstSaveAt.current = new Date());
    if (!payload.visitedAt && unsavedLocally) payload.visitedAt = savedAt.toISOString();
    const me = currentAccount()?.id;
    try{
      // a check-in made offline must reach the server before the visit that completes it; while it has not, the visit waits with it
      if (checkinWaiting(doctorId)) { await syncCheckins().catch(() => null); if (checkinWaiting(doctorId)) throw new Error("checkin-waiting"); }
      const res = await fetch("/api/visits", { method:"POST", headers:{ "content-type":"application/json", ...(me ? { "x-es-account": me } : {}) }, body: JSON.stringify(payload) });
      responseReceived = true;
      let j: { id?: unknown; error?: unknown } | null = null;
      try { j = await res.json(); } catch { if (res.ok) throw new Error("تعذر قراءة استجابة الحفظ"); }
      const responseId = (j as { id?: unknown } | null)?.id;
      if (res.ok && (typeof responseId !== "string" || !responseId.trim())) throw new Error("invalid save response");
      if (!res.ok) { serverRejected = true; throw new Error(j?.error ? (typeof j.error==="string"? j.error : JSON.stringify(j.error)) : "فشل الحفظ"); }
      const visitId = String((j as { id?: unknown }).id);
      const closed = (j as { closed_followups?: unknown }).closed_followups;
      if (Array.isArray(closed) && closed.length) undo({ text: closed.length === 1 ? "أُغلقت المتابعة مع حفظ الزيارة" : `أُغلقت ${closed.length} متابعات مع حفظ الزيارة`, undo: async () => {
        const r = await fetch("/api/followups", { method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify({ action: "reopen", ids: closed }) }).catch(() => null);
        toast(r?.ok ? "أُعيد فتح المتابعة" : "تعذر إعادة فتح المتابعة", r?.ok ? "success" : "error");
      } });
      setSavedVisitId(visitId); setUnsavedLocally(false);
      if (filesRef.current.length) await uploadPending(visitId);
      else { setDone(true); }
    }catch(err: unknown){
      if(!serverRejected && (!navigator.onLine || !responseReceived || String(err).includes("Failed to fetch") || String(err).includes("تعذر قراءة استجابة الحفظ") || String(err).includes("invalid save response"))){
        const waitsForCheckin = String(err).includes("checkin-waiting");
        const saved = await queueVisit(payload, savedAt, doctors.find(d=>d.id===doctorId)?.name);
        readLocal();
        if (!saved.ok) {
          // neither the server nor the device has it: the form, its key and its time stay as they are for another try
          setUnsavedLocally(true); setDeviceStorage(saved.reason);
          setErr(`لم تُحفظ الزيارة: لا يوجد اتصال، و${storageFailureText(saved.reason)}. أبقِ هذه الصفحة مفتوحة واضغط «إعادة المحاولة» عند عودة الاتصال أو بعد إفراغ مساحة — تُحفظ بالوقت نفسه ودون تكرار.`);
        } else {
          setUnsavedLocally(false);
          setErr(waitsForCheckin
            ? "تسجيل الحضور لهذا الطبيب لم يصل الخادم بعد — حُفظت الزيارة على الجهاز وستُرسل بعده تلقائيًا."
            : filesRef.current.length
            ? "لا يوجد اتصال — حُفظت الزيارة على الجهاز وستُرفع تلقائيًا عند عودة الاتصال. الملفات المرفقة لن تُرفع تلقائيًا، أضفها لاحقًا من صفحة الزيارات."
            : "لا يوجد اتصال — حُفظت الزيارة على الجهاز وستُرفع تلقائيًا عند عودة الاتصال");
        }
      } else {
        setErr(err instanceof Error? err.message: String(err));
      }
    } finally { setLoading(false); }
  }

  // ───────────── smart context, today's plan, catalog ─────────────
  const [ctx, setCtx] = useState<VisitContext | null>(null);
  const [ctxN, setCtxN] = useState(0); const [ctxFor, setCtxFor] = useState("");
  const [ctxLoading, setCtxLoading] = useState(false);
  const [todayPlan, setTodayPlan] = useState<TodayItem[]>([]);
  useEffect(() => {
    const t = riyadhToday();
    fetch(`/api/agenda?from=${t}&to=${t}`).then(r => r.ok ? r.json() : null).then(j => j && setTodayPlan((j.plan || []).map((p: Record<string, unknown>) => ({ id: String(p.id), doctor_id: String(p.doctor_id), doctor_name: String(p.doctor_name), clinic_name: String(p.clinic_name || ""), product_id: p.product_id ? String(p.product_id) : null, product_name: p.product_name ? String(p.product_name) : null, done: !!p.visit_id })))).catch(() => {});
    fetch("/api/products/catalog").then(r => r.ok ? r.json() : null).then(j => j && setCatalog(j.products)).catch(() => {});
  }, [setCatalog]);
  useEffect(() => {
    if (!doctorId) { setCtx(null); return; }
    let alive = true; setCtxLoading(true); setCloseFu(true);
    fetch(`/api/visits/context?doctorId=${doctorId}`).then(r => r.ok ? r.json() : null).then(j => { if (alive) { setCtx(j); setCtxFor(doctorId); } }).catch(() => {}).finally(() => alive && setCtxLoading(false));
    return () => { alive = false; };
  }, [doctorId, ctxN]);

  function pickDoctor(id: string) {
    if (!doctors.some(x => x.id === id)) return;
    setDoctorId(id); setQ(""); setClinicPick("");
    const productId = todayPlan.find(t => t.doctor_id === id && !t.done)?.product_id;
    if (productId && !presented.some(x => x.productId === productId) && products.some(p => p.id === productId)) setPresented(p => [...p, { productId, reaction: "neutral" }]);
  }
  async function presentFrom(productId?: string) {
    let list = catalog;
    if (!list) { try { const r = await fetch("/api/products/catalog"); if (!r.ok) throw 0; list = (await r.json()).products as DetailProduct[]; setCatalog(list); } catch { toast("تعذر فتح البروشورات — تأكد من الاتصال", "error"); return; } }
    if (!list.length) { toast("لا توجد منتجات للعرض", "info"); return; }
    const first = productId || ctx?.suggested?.find(id => list!.some(p => p.id === id)) || presented[0]?.productId || list[0].id;
    // suggested products first in the presenter strip
    const pri = [...new Set([first, ...(ctx?.suggested || []), ...presented.map(x => x.productId)])];
    setCatalog([...list].sort((a, b) => (pri.indexOf(a.id) + 1 || 99) - (pri.indexOf(b.id) + 1 || 99)));
    setPresenting(first);
  }

  const selectedDoctor = doctors.find(d => d.id === doctorId);
  // a doctor with several clinics: the rep says where he saw him, it is never guessed
  const hisClinics = selectedDoctor?.clinics ?? [];
  const clinicAt = hisClinics.find(c => c.id === clinicPick) ?? null;
  const clinicOwed = hisClinics.length > 1 && !clinicAt;
  const pickList = usePickDoctors(!!presenting);
  const checkin = allCheckins.filter(c => c.doctor_id === doctorId).at(-1) || null;
  const pname = (id: string) => products.find(p => p.id === id)?.name || "";
  const sampleState = collectSampleItems(sampleRows.some(r => r.quantity > 0) ? "yes" : "no", sampleRows);
  const sampleInvalid = !!sampleState.error;
  const sampleTotal = sampleState.items.reduce((a, x) => a + x.quantity, 0);
  // the notes write themselves from the answers until the rep edits them
  const autoText = (() => {
    const parts: string[] = [];
    if (presented.length) parts.push(`شرحت ${presented.map(x => `${pname(x.productId)} (${REACTION_LABELS[x.reaction]})`).join("، ")}`);
    const o = OUTCOMES.find(x => x.id === outcome); if (o) parts.push(o.note);
    if (sampleTotal) parts.push(`قدّمت ${sampleTotal} عينة`);
    if (followUpAt) parts.push(`متابعة ${fuLabel || followUpAt}`);
    return parts.length ? `${parts.join(". ")}.` : "";
  })();
  const effNotes = notesTouched ? notes : autoText;
  const notesLen = effNotes.trim().length;
  const notesOk = notesLen >= 10;
  const appendNote = (t: string) => { const b = effNotes.trim(); setNotesTouched(true); setNotes((b ? `${b}${/[.!؟?،,]$/.test(b) ? "" : "."} ` : "") + t); };
  const locked = !!savedVisitId;
  const productsView = useMemo(() => {
    const cat = new Map((catalog || []).map(p => [p.id, p]));
    const sug = ctx?.suggested || [];
    return [...products].sort((a, b) => (sug.indexOf(a.id) + 1 || 99) - (sug.indexOf(b.id) + 1 || 99) || Number(myProductIds.includes(b.id)) - Number(myProductIds.includes(a.id)) || a.name.localeCompare(b.name))
      .map(p => ({ ...p, cat: cat.get(p.id), suggested: sug.includes(p.id) }));
  }, [products, catalog, ctx, myProductIds]);
  const canSave = !loading && (locked || (!!doctorId && notesOk && !sampleInvalid && !compState.error));

  const riyadhDay = riyadhToday();
  const planDone = todayPlan.filter(t => t.done).length;
  const nextPlan = todayPlan.find(t => !t.done && t.doctor_id !== doctorId) || null;
  const planIds = useMemo(() => new Set(todayPlan.filter(t => !t.done).map(t => t.doctor_id)), [todayPlan]);
  const ckAt = useMemo(() => new Map(allCheckins.map(c => [c.doctor_id, c.at])), [allCheckins]);
  // doctors waiting for their visit first, then today's plan
  const listDoctors = useMemo(() => {
    const s = q.trim().toLowerCase();
    const rank = (d: Doctor) => (ckAt.has(d.id) ? 2 : 0) + (planIds.has(d.id) ? 1 : 0);
    return (s ? doctors.filter(d => `${d.name} ${d.clinic_name} ${d.city} ${(d.clinics ?? []).map(c => c.name).join(" ")}`.toLowerCase().includes(s)) : [...doctors].sort((a, b) => rank(b) - rank(a))).slice(0, 8);
  }, [q, doctors, planIds, ckAt]);
  const [online, setOnline] = useState(true);
  useEffect(() => { const f = () => setOnline(navigator.onLine); f(); window.addEventListener("online", f); window.addEventListener("offline", f); return () => { window.removeEventListener("online", f); window.removeEventListener("offline", f); }; }, []);
  const detect = useMemo(() => notesTouched && notesLen >= 6 ? ruleInsights(notes, riyadhDay) : null, [notes, notesTouched, notesLen, riyadhDay]);
  const [detectOff, setDetectOff] = useState("");
  const competitorNoted = !!detect?.objections.includes("competitor");
  useEffect(() => { if (competitorNoted) openCompetitors(); }, [competitorNoted, openCompetitors]);

  if (done) return <SuccessScreen visitId={savedVisitId} doctor={selectedDoctor?.name || ""} doctorId={doctorId} next={nextPlan} pending={allCheckins.find(c => c.doctor_id !== doctorId) || null} onNew={() => { window.location.href = "/visits/new"; }} />;

  // ───────────── doctor ─────────────
  const doctorSection = selectedDoctor ? (
    <Card>
      <div className="flex items-center gap-3">
        <Avatar text={ctx?.doctor.classification || selectedDoctor.classification || selectedDoctor.name.slice(0, 1)} />
        <div className="min-w-0 flex-1"><div className="truncate text-lg font-semibold text-[var(--ink)]" dir="auto">{selectedDoctor.name}</div><div className="truncate text-xs text-[var(--muted)]" dir="auto">{[ctx?.doctor.specialty, selectedDoctor.clinic_name, selectedDoctor.city].filter(Boolean).join(" · ")}</div></div>
        {ctx?.doctor.phone && <a href={`tel:${String(ctx.doctor.phone).replace(/\s/g, "")}`} className="es-iconbtn !h-11 !w-11" title="اتصال" aria-label="اتصال"><Icon name="phone" size={18} /></a>}
        {!locked && <button type="button" onClick={() => { setDoctorId(""); setQ(""); setClinicPick(""); }} className="rounded-xl px-2 py-2 text-xs font-medium text-[var(--accent-text)] hover:text-[var(--danger)]">تغيير</button>}
      </div>
      {hisClinics.length > 1 && <div id="visit-clinic" role="group" aria-label="أين تمت الزيارة؟" className="mt-4">
        <div className="mb-2 text-[13px] font-semibold text-[var(--ink)]">أين تمت الزيارة؟</div>
        <div className="grid gap-2 sm:grid-cols-2">{hisClinics.map(c => <button key={c.id} type="button" disabled={locked} aria-pressed={clinicPick === c.id} onClick={() => { setClinicPick(c.id); setErr(null); }}
          className={`flex min-h-12 items-center gap-2 rounded-2xl px-3 py-2 text-right text-sm transition ${clinicPick === c.id ? "bg-[var(--accent)] text-[var(--accent-ink)]" : "bg-[var(--surface-2)] text-[var(--ink)] hover:bg-[var(--surface-3)]"}`}>
          <Icon name={clinicPick === c.id ? "check" : "clinic"} size={16} className="shrink-0" /><span className="min-w-0"><span className="block truncate font-medium" dir="auto">{c.name}</span>{c.city && <span className="block truncate text-[11.5px] opacity-80" dir="auto">{c.city}</span>}</span></button>)}</div>
      </div>}
      {checkin && <div className={`mt-3 flex items-center gap-2 rounded-2xl px-3 py-2 text-xs font-medium ${TONE.ok}`}><Icon name="map" size={14} className="shrink-0" />حضور {hm(checkin.at)} — وقت الزيارة وموقعها من تسجيل الحضور</div>}
    </Card>
  ) : (
    <Card>
      <Title title="من الطبيب؟" icon="search" />
      <label className="relative block"><Icon name="search" size={18} className="pointer-events-none absolute right-4 top-1/2 -translate-y-1/2 text-[var(--muted)]" />
        <input value={q} onChange={e => { setQ(e.target.value); }} placeholder="ابحث باسم الطبيب أو العيادة أو المدينة" aria-label="بحث عن طبيب"
          className={`${FIELD} !min-h-14 !pr-11 !text-base`} /></label>
      <div className="mt-3 flex flex-col gap-1">{listDoctors.map(d => (
        <button key={d.id} type="button" onClick={() => pickDoctor(d.id)} className="flex min-h-16 items-center gap-3 rounded-2xl p-2 text-right transition hover:bg-[var(--surface-2)]">
          <Avatar soft text={d.name.replace(/^(د|dr)\.?\s*/i, "").slice(0, 2).toUpperCase()} />
          <span className="min-w-0 flex-1"><span className="block truncate font-medium text-[var(--ink)]" dir="auto">{d.name}</span><span className="block truncate text-xs text-[var(--muted)]" dir="auto">{[d.clinic_name, d.city].filter(Boolean).join(" · ")}</span></span>
          {ckAt.has(d.id) ? <Pill tone="warn">حضور {hm(ckAt.get(d.id)!)}</Pill> : planIds.has(d.id) && <Pill tone="ok">في الخطة</Pill>}
          {d.classification && <span className="grid h-7 w-7 place-items-center rounded-[9px] bg-[var(--surface-2)] text-[11px] font-bold text-[var(--ink-soft)]">{String(d.classification).toUpperCase()}</span>}
        </button>))}
        {!listDoctors.length && <div className="rounded-2xl bg-[var(--surface-2)] p-4 text-center text-sm text-[var(--muted)]">لا توجد نتائج</div>}
      </div>
    </Card>
  );

  // ───────────── products + reaction + samples ─────────────
  // «منتجات الزيارة السابقة نفسها»: what was presented last time and is not picked yet
  const sameIds = (ctx?.history[0]?.presented || []).map(x => x.product_id).filter(id => products.some(p => p.id === id) && !presented.some(x => x.productId === id));
  const addSame = () => { setPresented(prev => [...prev, ...sameIds.filter(id => !prev.some(x => x.productId === id)).map(productId => ({ productId, reaction: "neutral" as Reaction }))]); toast(`أُضيف ${sameIds.length} منتج كما في المرة السابقة`, "success"); };
  const productsSection = (status === "completed" || presented.length > 0) && <Card>
    <Title title="المنتجات وتفاعل الطبيب" icon="products" />
    {sameIds.length > 0 && <button type="button" onClick={addSame} className="es-btn-soft mb-2 min-h-12 w-full"><Icon name="repeat" size={16} />منتجات الزيارة السابقة نفسها ({sameIds.length})</button>}
    <div className="space-y-2">{productsView.map(p => {
      const sel = presented.find(x => x.productId === p.id); const row = sampleRows.find(x => x.productId === p.id); const qty = row?.quantity || 0; const b = p.cat?.brochures?.[0];
      return <div key={p.id} className={`rounded-[20px] p-3 transition-all ${sel ? "bg-[var(--accent-soft)] ring-2 ring-[var(--accent-strong)]" : "bg-[var(--surface-2)]"}`}>
        <div className="flex items-center gap-3">
          <div className="relative h-11 w-11 shrink-0 overflow-hidden rounded-xl" style={{ background: p.cat?.color || "var(--accent-soft)" }}>
            {b ? <BrochureCover url={brochureUrl(b.id)} mime={b.mime} className="h-full w-full bg-[var(--surface)]" /> : !p.cat?.image_available ? <div className={`grid h-full w-full place-items-center text-sm font-semibold ${p.cat?.color ? "text-white" : "text-[var(--ink)]"}`}>{p.name.slice(0, 2).toUpperCase()}</div> : <ProductThumb id={p.id} name={p.name} />}
            {sel && <span className="absolute inset-0 grid place-items-center bg-[color-mix(in_oklab,var(--accent)_70%,transparent)] text-[var(--accent-ink)]"><Icon name="check" size={18} /></span>}
          </div>
          <div className="min-w-0 flex-1"><div className="flex items-center gap-1.5"><b className="truncate text-[15px] font-medium text-[var(--ink)]" dir="auto">{p.name}</b>{p.suggested && <Pill tone="warn">مقترح</Pill>}{myProductIds.includes(p.id) && <Pill tone="ok">منتجي</Pill>}</div>
            <div className="truncate text-[11px] text-[var(--muted)]">{p.cat?.tagline || PRODUCT_DESC[p.name] || ""}</div></div>
        </div>
        <div className="mt-2.5 grid grid-cols-3 gap-2">{(Object.keys(REACTION_LABELS) as Reaction[]).map(v => { const on = sel?.reaction === v;
          return <button key={v} type="button" onClick={() => react(p.id, v)} aria-pressed={on} className={`min-h-11 rounded-2xl text-[13px] font-medium transition active:scale-95 ${on ? RX_ON[v] : "bg-[var(--surface)] text-[var(--ink-soft)]"}`}>{REACTION_LABELS[v]}</button>; })}</div>
        {sel && status === "completed" && <div className="mt-2.5 flex items-center justify-between gap-2 text-xs font-medium text-[var(--ink-soft)]"><span>العينات</span><span className="flex items-center gap-2">
          <button type="button" aria-label={`تقليل عينات ${p.name}`} onClick={() => updateSample(p.id, { quantity: Math.max(0, qty - 1) })} disabled={!qty} className="grid h-10 w-10 place-items-center rounded-xl bg-[var(--surface)] text-lg text-[var(--ink)] disabled:opacity-30">−</button>
          <b className="w-6 text-center text-base font-medium tabular-nums text-[var(--ink)]">{qty}</b>
          <button type="button" aria-label={`زيادة عينات ${p.name}`} onClick={() => updateSample(p.id, { quantity: Math.min(10000, qty + 1) })} className="grid h-10 w-10 place-items-center rounded-xl bg-[var(--accent)] text-lg text-[var(--accent-ink)]">+</button></span></div>}
        {sel && qty > 0 && <div className="mt-2 flex flex-wrap gap-1.5">{(Object.keys(PURPOSE_LABELS) as SamplePurpose[]).map(v => <button key={v} type="button" onClick={() => updateSample(p.id, { purpose: v })} aria-pressed={row?.purpose === v}
          className={`min-h-9 rounded-full px-3 text-xs font-medium transition ${row?.purpose === v ? "bg-[var(--accent)] text-[var(--accent-ink)]" : row?.purpose ? "bg-[var(--surface)] text-[var(--muted)]" : TONE.warn}`}>{PURPOSE_LABELS[v]}</button>)}</div>}
      </div>; })}</div>
    {sampleInvalid && <div className={`mt-2 rounded-xl p-2 text-xs font-medium ${TONE.warn}`}>{sampleState.error}</div>}
  </Card>;

  // ───────────── result + notes ─────────────
  const pickOutcome = (o: Outcome) => {
    if (outcome === o.id) { setOutcome(""); setStatus("completed"); return; }
    if (o.id === "competitor") openCompetitors();
    setOutcome(o.id); setStatus(o.status); if (o.status !== "completed") setSampleRows([]);
    // the next step this result usually means, unless the rep already wrote his own
    const step = NEXT_STEP[o.id as OutcomeId];
    if (step && (!followUpNote.trim() || Object.values(NEXT_STEP).includes(followUpNote))) setFollowUpNote(step);
  };
  const found = detect ? [...detect.objections.map(k => `اعتراض: ${OBJECTIONS[k]}`), ...detect.positives.map(k => POSITIVES[k])] : [];
  const fuSuggest = detect?.follow_up && detect.follow_up.date !== followUpAt && detectOff !== detect.follow_up.date ? detect.follow_up : null;
  const notesSection = <Card>
    <Title title="النتيجة والملاحظات" icon="check" />
    <div className="flex flex-wrap gap-1.5">{OUTCOMES.map(o => <button key={o.id} type="button" onClick={() => pickOutcome(o)} aria-pressed={outcome === o.id}
      className={`flex min-h-10 items-center gap-1.5 rounded-full px-3 text-[13px] font-medium transition active:scale-95 ${outcome === o.id ? "bg-[var(--accent)] text-[var(--accent-ink)]" : o.tone}`}><Icon name={o.icon} size={14} />{o.label}</button>)}</div>
    <div className="mt-3 mb-2 flex items-center justify-between gap-2"><label htmlFor="visit-notes" className="text-sm font-medium text-[var(--ink)]">ملاحظات الزيارة <span className="text-[var(--danger)]">*</span></label>
      {!notesTouched && effNotes ? <span className="flex items-center gap-1 text-[11.5px] text-[var(--accent-text)]"><Icon name="sparkle" size={13} />كُتبت من إجاباتك</span>
        : notesOk ? <Pill tone="ok"><Icon name="check" size={12} /></Pill> : notesTouched && notesLen > 0 ? <Pill tone="bad">{`متبقٍ ${Math.max(0, 10 - notesLen)} حرف`}</Pill> : <span className="text-[11.5px] text-[var(--muted)]">تُكتب تلقائيًا عند اختيار النتيجة</span>}</div>
    <div className="relative">
      <textarea id="visit-notes" value={effNotes} onChange={e => { setNotesTouched(true); setNotes(e.target.value); }} rows={4} placeholder="اكتب ما حدث باختصار… أو اضغط الميكروفون وتحدّث"
        className={`${AREA} min-h-28 resize-none !pl-16 !text-[15px] !leading-7`} dir="auto" />
      <div className="absolute bottom-3 left-3"><VoiceNote compact onText={appendNote} /></div>
    </div>
    {(found.length > 0 || fuSuggest || detect?.next) && <div className="es-pop mt-3 rounded-2xl bg-[var(--surface-2)] p-3 text-xs font-medium text-[var(--ink-soft)]">
      {found.length > 0 && <div className="flex items-start gap-1.5"><Icon name="sparkle" size={14} className="mt-0.5 shrink-0 text-[var(--accent-text)]" />رُصد: {found.join(" · ")}</div>}
      {detect?.next && <div className="mt-1 text-[var(--accent-text)]">الخطوة التالية: {detect.next}</div>}
      {fuSuggest && <div className="mt-2 flex items-center justify-between gap-2 rounded-xl bg-[var(--surface)] p-2"><span>متابعة {fuSuggest.reason} ({fuSuggest.date.slice(5).split("-").reverse().join("/")})</span>
        <span className="flex shrink-0 gap-1"><button type="button" onClick={() => { setFollowUpAt(fuSuggest.date); setFuLabel(""); }} className="rounded-lg bg-[var(--accent)] px-3 py-1.5 text-[var(--accent-ink)]">موافق</button><button type="button" onClick={() => setDetectOff(fuSuggest.date)} className="rounded-lg px-3 py-1.5 text-[var(--muted)] hover:text-[var(--ink)]">لا</button></span></div>}
    </div>}
  </Card>;

  // ───────────── next step ─────────────
  const custom = !!followUpAt && !fuLabel;
  const followSection = <Card>
    <div id="next-step" />
    <Title title="الخطوة التالية" icon="repeat" />
    {stepNeeded && <p className={`mb-2 rounded-xl p-2 text-xs font-medium ${stepOwed ? TONE.warn : "bg-[var(--surface-2)] text-[var(--muted)]"}`}>{stepOwed ? `${stepOwed}: اختر موعدًا.` : "الخطوة التالية وموعدها مسجّلان لهذه النتيجة."}</p>}
    <div className="flex flex-wrap gap-1.5">
      {FU.map(([l, d]) => { const v = fuDate(d), on = followUpAt === v && fuLabel === l; return <button key={l} type="button" onClick={() => { setFollowUpAt(on ? "" : v); setFuLabel(on ? "" : l); }} aria-pressed={on}
        className={`min-h-11 rounded-full px-4 text-sm font-medium transition ${on ? "bg-[var(--accent)] text-[var(--accent-ink)]" : "bg-[var(--surface-2)] text-[var(--ink)] hover:bg-[var(--surface-3)]"}`}>{l}</button>; })}
    </div>
    <input type="date" min={riyadhDay} value={custom ? followUpAt : ""} onChange={e => { setFollowUpAt(e.target.value); setFuLabel(""); }} aria-label="تاريخ متابعة آخر" className={`${FIELD} mt-3 !min-h-12 ${custom ? "" : "text-[var(--muted)]"}`} />
    {(followUpAt || stepNeeded) && <input value={followUpNote} onChange={e => setFollowUpNote(e.target.value)} placeholder="المطلوب في المتابعة (مثال: توصيل عينات)" aria-label="المطلوب في المتابعة" className={`${FIELD} mt-3 !min-h-12`} />}
  </Card>;

  // ───────────── the doctor's open follow-ups close with this visit ─────────────
  const openFus = ctx && ctxFor === doctorId ? ctx.followups : [];
  const fuTasks = openFus.filter(f => f.source === "task");
  const visitDone = status === "completed";
  // one visit per doctor per day: told here before the rep fills the form, including a visit still waiting on the device (the server decides)
  const blocks = (s: string) => visitDone ? isDoneStatus(s) : s !== "cancelled";
  const repeatToday = !!doctorId && !savedVisitId && !done && (
    (!!ctx && ctxFor === doctorId && ctx.history.some(h => h.mine && blocks(h.status) && sameRiyadhDay(h.visited_at, new Date())))
    || local.mine.some(q => q.payload.doctorId === doctorId && q.payload.idempotencyKey !== idempotencyKey && blocks(String(q.payload.status)) && sameRiyadhDay(String(q.payload.visitedAt || q.at), new Date())));
  const closeIds = visitDone && closeFu ? fuTasks.map(f => f.id) : [];
  const fuAlert = openFus.length > 0 && <section role="note" className={`es-card-in rounded-2xl p-4 ${TONE.warn}`}>
    <div className="flex items-start gap-3">
      <Icon name="repeat" size={18} className="mt-0.5 shrink-0" />
      <div className="min-w-0 flex-1 space-y-1.5">
        <p className="text-sm font-semibold">{openFus.length === 1 ? "لهذا الطبيب متابعة مفتوحة" : `لهذا الطبيب ${openFus.length} متابعات مفتوحة`}</p>
        <ul className="space-y-0.5 text-[13px] text-[var(--ink-soft)]">{openFus.map(f => <li key={f.source + f.id} dir="auto">{f.note || "متابعة"} · <span className="tabular-nums">{f.due}</span></li>)}</ul>
        {!visitDone ? <p className="text-xs text-[var(--muted)]">تبقى المتابعة مفتوحة لأن الزيارة لم تتم.</p>
          : fuTasks.length > 0 ? <label className="flex min-h-11 cursor-pointer items-center gap-2.5 text-sm font-medium text-[var(--ink)]">
            <input type="checkbox" checked={closeFu} onChange={e => setCloseFu(e.target.checked)} className="h-5 w-5 accent-[var(--accent)]" />أغلق المتابعة مع حفظ الزيارة</label>
          : <p className="text-xs text-[var(--muted)]">تُغلق تلقائيًا مع حفظ الزيارة.</p>}
      </div>
    </div>
  </section>;

  // ───────────── «تفاصيل أكثر» ─────────────
  const moreSection = <details open={more} onToggle={e => setMore(e.currentTarget.open)} className="group">
    <summary className="es-card flex cursor-pointer list-none items-center gap-3 !py-3.5 [&::-webkit-details-marker]:hidden">
      <span className="grid h-10 w-10 shrink-0 place-items-center rounded-[13px] bg-[var(--surface-2)] text-[var(--ink-soft)]"><Icon name="more" size={18} /></span>
      <span className="min-w-0 flex-1"><span className="es-card-title block">تفاصيل أكثر</span><span className="block truncate text-[11.5px] text-[var(--muted)]">الطبيب · البروشور · المنافسون · الموقع · المرفقات</span></span>
      {(compState.items.length > 0 || files.length > 0) && <Pill tone="warn">{compState.items.length + files.length}</Pill>}
      <Icon name="chevron" size={18} className="shrink-0 text-[var(--muted)] transition group-open:rotate-180" />
    </summary>
    <div className="mt-3 space-y-3">
      {doctorId && <ContextCard ctx={ctx} loading={ctxLoading} products={products} onPresent={presentFrom} doctorId={doctorId} onSame={ids => { const ok = ids.filter(id => products.some(p => p.id === id)); setPresented(prev => [...prev, ...ok.filter(id => !prev.some(x => x.productId === id)).map(productId => ({ productId, reaction: "neutral" as Reaction }))]); if (ok.length) toast(`أُضيف ${ok.length} منتج كما في المرة السابقة`, "success"); }} already={presented.map(x => x.productId)} onChanged={() => setCtxN(n => n + 1)} />}
      <fieldset disabled={locked} className="m-0 min-w-0 space-y-3 border-0 p-0">
        <button type="button" onClick={() => void presentFrom()} className="es-btn-soft min-h-12 w-full !bg-[var(--surface)]"><Icon name="library" size={17} />اعرض البروشور على الطبيب</button>
        <CompetitorBox catalog={competitorCatalog} rows={compRows} set={setCompRows} open={compOpen} setOpen={setCompOpen} error={compState.error} />
      </fieldset>
      <Card>
        <Title title="الموقع والمرفقات" icon="map" />
        <div className={`flex min-h-14 items-center gap-3 rounded-2xl p-3 ${checkin || gps ? TONE.ok : TONE.warn}`}>
          <Icon name={checkin || gps ? "check" : "map"} size={18} className="shrink-0" />
          <span className="flex-1 text-sm font-medium">{checkin ? `من تسجيل الحضور (${hm(checkin.at)})` : gpsLoading ? "جارٍ تحديد الموقع…" : gps ? `تم تسجيل موقعك · دقة ${Math.round(gps.accuracy_m)}م` : gpsStatus}</span>
          {!checkin && <button type="button" onClick={captureGps} disabled={gpsLoading} className="rounded-xl bg-[var(--surface)] px-3 py-2 text-xs font-medium text-[var(--ink)] hover:bg-[var(--surface-3)]">تحديث</button>}
        </div>
        <div className="mt-3 grid grid-cols-2 gap-3">
          <label className="flex min-h-14 cursor-pointer items-center justify-center gap-2 rounded-2xl bg-[var(--surface-2)] text-sm font-medium text-[var(--ink)] transition hover:bg-[var(--surface-3)]"><Icon name="upload" size={18} />صورة<input type="file" accept="image/*" capture="environment" className="sr-only" onChange={e => { void addFiles(e.target.files); e.target.value = ""; }} /></label>
          <label className="flex min-h-14 cursor-pointer items-center justify-center gap-2 rounded-2xl bg-[var(--surface-2)] text-sm font-medium text-[var(--ink)] transition hover:bg-[var(--surface-3)]"><Icon name="file" size={18} />ملف<input type="file" accept="image/*,application/pdf" multiple className="sr-only" onChange={e => { void addFiles(e.target.files); e.target.value = ""; }} /></label>
        </div>
        {files.length > 0 && <div className="mt-3 grid grid-cols-3 gap-2 sm:grid-cols-4">{files.map(item => (
          <div key={item.id} className="relative overflow-hidden rounded-xl bg-[var(--surface-2)]">
            <div className="aspect-square bg-[var(--surface-2)]">{item.preview ? <img src={item.preview} alt="" className="h-full w-full object-cover" /> : <div className="grid h-full place-items-center text-xs font-semibold text-[var(--ink-soft)]">PDF</div>}</div>
            {item.state === "uploading" && <div className="absolute inset-x-0 bottom-0 h-1.5 bg-[var(--surface-3)]"><div className="h-full bg-[var(--accent-strong)]" style={{ width: `${item.progress}%` }} /></div>}
            {item.state === "done" && <span className="absolute left-1 top-1 grid h-6 w-6 place-items-center rounded-full bg-[var(--accent-strong)] text-[var(--surface)]"><Icon name="check" size={13} /></span>}
            {item.state === "error" && <div className="absolute inset-x-0 bottom-0 truncate bg-[var(--danger)] p-0.5 text-center text-[10px] text-[var(--surface)]">{item.error || "تعذر"}</div>}
            {item.state !== "uploading" && item.state !== "done" && <button type="button" onClick={() => removeFile(item.id)} className="absolute right-1 top-1 grid h-6 w-6 place-items-center rounded-full bg-[color-mix(in_oklab,var(--ink)_60%,transparent)] text-[var(--surface)]" aria-label="حذف"><Icon name="x" size={13} /></button>}
          </div>))}</div>}
      </Card>
    </div>
  </details>;

  const banners = <>
    {!online && <div role="status" className={`flex items-center gap-1.5 rounded-2xl p-3 text-sm font-medium ${TONE.warn}`}><Icon name="warn" size={16} className="shrink-0" />لا يوجد اتصال — ستُحفظ الزيارة على الجهاز وتُرسل تلقائيًا عند عودة الاتصال</div>}
    {deviceStorage && <div role="alert" className={`flex items-start gap-1.5 rounded-2xl p-3 text-sm font-medium ${TONE.bad}`}><Icon name="warn" size={16} className="mt-0.5 shrink-0" /><span>{storageFailureText(deviceStorage)} — لن تُحفظ الزيارة على هذا الجهاز إذا انقطع الاتصال. سجّلها والاتصال متاح، أو أفرغ مساحة ثم أعد فتح الصفحة.</span></div>}
    {local.storage && local.storage !== deviceStorage && <div role="alert" className={`rounded-2xl p-3 text-sm font-medium ${TONE.bad}`}>تعذرت قراءة الزيارات المحفوظة على هذا الجهاز: {storageFailureText(local.storage)}.</div>}
    {offlineQueued > 0 && <div className={`rounded-2xl p-3 ${TONE.warn}`}><div className="flex items-center justify-between gap-2"><span className="flex items-center gap-1.5 text-sm font-medium"><Icon name="warn" size={16} className="shrink-0" />{offlineQueued} زيارة محفوظة على الجهاز لم تُرسل بعد</span><button type="button" onClick={() => void flushQueue()} className="shrink-0 rounded-xl bg-[var(--surface)] px-3 py-1.5 text-xs font-medium text-[var(--ink)]">مزامنة الآن</button></div>
      {queueNote && <div role="alert" className="mt-2 text-xs font-medium text-[var(--danger)]">{queueNote}{queueNote === SESSION_EXPIRED && <> — <a href="/login" target="_blank" rel="noopener" className="underline">تسجيل الدخول</a></>}</div>}</div>}
    {local.unknown.length > 0 && <div role="alert" className={`rounded-2xl p-3 ${TONE.warn}`}>
      <div className="flex items-center gap-1.5 text-sm font-medium"><Icon name="warn" size={16} className="shrink-0" />{local.unknown.length} زيارة محفوظة على هذا الجهاز دون حساب معروف</div>
      <p className="mt-1 text-xs">حُفظت قبل أن يُسجَّل صاحب كل زيارة على الجهاز. لن تُرسل إلا إذا أكدت أنها لك، ولن تُحذف إلا بطلبك.</p>
      <ul className="mt-2 space-y-2">{local.unknown.map(x => <li key={itemId(x)} className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-[var(--surface)] p-2 text-xs">
        <div className="min-w-0 font-medium text-[var(--ink)]" dir="auto">{x.doctor || doctors.find(d => d.id === x.payload.doctorId)?.name || "طبيب"} · {new Date(x.at).toLocaleString("ar-SA-u-nu-latn-ca-gregory", { timeZone: "Asia/Riyadh", dateStyle: "medium", timeStyle: "short" })}</div>
        <div className="flex gap-1.5"><button type="button" onClick={() => { if (confirm("تأكيد أن هذه الزيارة لك؟ ستُرسل باسم حسابك.")) void claimUnknownVisit(itemId(x)).then(() => flushQueue()); }} className="rounded-lg bg-[var(--surface-2)] px-2.5 py-1 font-medium text-[var(--ink)]">هذه لي</button>
          <button type="button" onClick={() => { if (confirm("حذف هذه الزيارة من الجهاز نهائيًا؟")) void dropUnknownVisit(itemId(x)).then(readLocal); }} className="rounded-lg px-2.5 py-1 font-medium text-[var(--danger)]">حذف</button></div></li>)}</ul></div>}
    {local.others.length > 0 && <div role="status" className={`rounded-2xl p-3 text-xs font-medium ${TONE.mute}`}>على هذا الجهاز {local.others.length} زيارة غير مرسلة تخص {[...new Set(local.others.map(x => x.ownerName || "حساب آخر"))].join("، ")}. تبقى محفوظة وتُرسل عند دخول صاحبها.</div>}
    {unreadable > 0 && <div role="status" className={`rounded-2xl p-3 text-xs font-medium ${TONE.warn}`}>على هذا الجهاز {unreadable} نسخة من بيانات محفوظة تعذرت قراءتها. لم تُحذف — أبلغ المدير قبل مسح بيانات المتصفح.</div>}
    {failedVisits.length > 0 && <div role="alert" className={`rounded-2xl p-3 ${TONE.bad}`}>
      <div className="flex items-center gap-1.5 text-sm font-medium"><Icon name="warn" size={16} />{failedVisits.length} زيارة لم تُحفظ على الخادم</div>
      <ul className="mt-2 space-y-2">{failedVisits.map(f => <li key={itemId(f)} className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-[var(--surface)] p-2 text-xs">
        <div className="min-w-0"><div className="font-medium text-[var(--ink)]" dir="auto">{f.doctor || doctors.find(d => d.id === f.payload.doctorId)?.name || "طبيب"} · {new Date(f.at).toLocaleString("ar-SA-u-nu-latn-ca-gregory", { timeZone: "Asia/Riyadh", dateStyle: "medium", timeStyle: "short" })}</div>
          <div className="mt-0.5 text-[var(--danger)]">{f.reason}</div></div>
        <div className="flex gap-1.5"><button type="button" onClick={() => void retryFailed(itemId(f))} className="rounded-lg bg-[var(--surface-2)] px-2.5 py-1 font-medium text-[var(--ink)]">إعادة المحاولة</button>
          <button type="button" onClick={() => { if (confirm("حذف هذه الزيارة من الجهاز نهائيًا؟")) void dropFailed(itemId(f)); }} className="rounded-lg px-2.5 py-1 font-medium text-[var(--danger)]">حذف</button></div></li>)}</ul></div>}
    {locked && <div role="status" className={`flex items-center gap-1.5 rounded-2xl p-3 text-sm font-medium ${TONE.ok}`}><Icon name="check" size={16} />حُفظت الزيارة — يتبقى رفع الملفات فقط</div>}
  </>;

  const hint = !doctorId ? "اختر الطبيب" : repeatToday ? "زيارة هذا الطبيب مسجلة اليوم" : !notesOk ? "اختر النتيجة أو اكتب ملاحظة قصيرة" : sampleState.error || compState.error;
  return (
    <form onSubmit={submit} className={`mx-auto mt-1 max-w-2xl space-y-3 pb-6 ${doctorId ? "md:max-w-5xl" : ""}`}>
      {role === "sales_rep" && <EntryTabs active="visit" />}
      <div>
        {todayPlan.length > 0 && <p className="text-xs font-medium text-[var(--accent-text)]">زيارات اليوم · {planDone} من {todayPlan.length}</p>}
        <h1 className="text-xl font-semibold text-[var(--ink)]">{checkin ? "إكمال الزيارة" : "تسجيل زيارة"}</h1>
      </div>
      {banners}
      {/* iPad: products beside the result, notes and next step, so the visit is logged without scrolling */}
      <fieldset disabled={locked} className="m-0 min-w-0 space-y-3 border-0 p-0">
        {doctorSection}
        {repeatToday && <div role="alert" className={`flex items-start gap-1.5 rounded-2xl p-3 text-sm font-medium ${TONE.warn}`}><Icon name="warn" size={16} className="mt-0.5 shrink-0" /><span>{SAME_DAY_ERROR}</span></div>}
        {doctorId && <div className="space-y-3 md:grid md:grid-cols-2 md:items-start md:gap-3 md:space-y-0">
          <div className="min-w-0 space-y-3">{productsSection}</div>
          <div className="min-w-0 space-y-3">{notesSection}{followSection}{fuAlert}</div>
        </div>}
      </fieldset>
      {doctorId && moreSection}
      {err && <div role="alert" className={`rounded-2xl p-3 text-sm ${TONE.bad}`}>{err}</div>}
      {doctorId && <div className="sticky bottom-[4.75rem] z-30 space-y-2 lg:bottom-4">
        <button type="submit" disabled={!canSave} className="es-btn-accent min-h-14 w-full !text-lg shadow-lg disabled:opacity-60">{loading ? "جارٍ الحفظ…" : locked ? "إعادة رفع الملفات" : unsavedLocally ? "إعادة المحاولة" : "حفظ الزيارة"}</button>
        {!locked && !canSave && hint && <p className="mx-auto w-fit rounded-full bg-[var(--surface)] px-3 py-1 text-center text-xs font-medium text-[var(--muted)] shadow-sm">{hint}</p>}
        {locked && <button type="button" onClick={() => setDone(true)} className="es-btn-soft w-full !bg-[var(--surface)]">المتابعة دون الملفات</button>}
      </div>}
      {presenting && catalog && <DetailingPresenter products={catalog} startId={presenting} doctor={selectedDoctor ? { id: selectedDoctor.id, name: selectedDoctor.name } : null} initialReactions={Object.fromEntries(presented.map(x => [x.productId, x.reaction]))} onClose={presenterClosed}
        endPick={locked ? undefined : { doctors: pickList, search: doctors, onPick: d => { if (d.id !== doctorId) pickDoctor(d.id); } }} />}
    </form>
  );
}

type Outcome = { id: string; label: string; icon: string; status: "completed" | "postponed" | "cancelled"; note: string; tone: string };
const POS = "bg-[var(--surface-2)] text-[var(--accent-text)] hover:bg-[var(--surface-3)]", NEU = "bg-[var(--surface-2)] text-[var(--ink)] hover:bg-[var(--surface-3)]", NEG = "bg-[var(--surface-2)] text-[var(--danger)] hover:bg-[var(--surface-3)]", LATER = "bg-[var(--surface-2)] text-[var(--ink-soft)] hover:bg-[var(--surface-3)]";
/** One tap = the visit's result: sets the status and a sentence for the auto-written notes. */
const OUTCOMES: Outcome[] = [
  { id: "interested", label: OUTCOME_AR.interested, icon: "star", status: "completed", note: "الطبيب مهتم وطلب تفاصيل أكثر", tone: POS },
  { id: "quote", label: OUTCOME_AR.quote, icon: "receipt", status: "completed", note: "طلب عرض سعر", tone: POS },
  { id: "samples", label: OUTCOME_AR.samples, icon: "samples", status: "completed", note: "طلب عينات إضافية", tone: POS },
  { id: "trial", label: OUTCOME_AR.trial, icon: "products", status: "completed", note: "سيجرب المنتج مع المرضى", tone: NEU },
  { id: "followup", label: OUTCOME_AR.followup, icon: "repeat", status: "completed", note: "يحتاج متابعة قريبة", tone: NEU },
  { id: "price", label: OUTCOME_AR.price, icon: "wallet", status: "completed", note: "لديه تحفظ على السعر", tone: NEG },
  { id: "competitor", label: OUTCOME_AR.competitor, icon: "flag", status: "completed", note: "يتعامل مع منتج منافس", tone: NEG },
  { id: "no", label: OUTCOME_AR.no, icon: "x", status: "completed", note: "الطبيب غير مهتم حاليًا", tone: NEG },
  { id: "later", label: OUTCOME_AR.later, icon: "time", status: "postponed", note: "تأجلت الزيارة", tone: LATER },
  { id: "absent", label: OUTCOME_AR.absent, icon: "account", status: "cancelled", note: "الطبيب غير موجود", tone: LATER },
];
const FU: Array<[string, number]> = [["غداً", 1], ["بعد أسبوع", 7], ["بعد أسبوعين", 14], ["بعد شهر", 30]];
const RX_ON: Record<Reaction, string> = { interested: "bg-[var(--accent)] text-[var(--accent-ink)]", neutral: "bg-[var(--surface-3)] text-[var(--ink)]", not_interested: "bg-[var(--danger)] text-[var(--surface)]" };
const hm = (iso: string) => new Intl.DateTimeFormat("ar-EG-u-nu-latn", { hour: "numeric", minute: "2-digit", timeZone: "Asia/Riyadh" }).format(new Date(iso));

// ───────────── helpers ─────────────
type TodayItem = { id: string; doctor_id: string; doctor_name: string; clinic_name: string; product_id: string | null; product_name: string | null; done: boolean };
type VisitContext = {
  doctor: { classification: string | null; specialty: string | null; phone: string | null; visits_per_month: number | null };
  history: Array<{ id: string; visited_at: string; status: string; notes: string; rep_name: string; mine: boolean; presented: Array<{ product_id: string; name: string; reaction: string }>; samples: number }>;
  followups: Array<{ id: string; source: "visit" | "task"; due: string; note: string }>; plan: { note: string; product_name: string | null; priority: string } | null; suggested: string[]; daysSince: number | null; brief?: string | null;
};

function Card({ children, className = "" }: { children: React.ReactNode; className?: string }) {
  return <section className={`es-card es-card-in ${className}`}>{children}</section>;
}
function Title({ title, icon }: { title: string; icon: string }) {
  return <div className="mb-3 flex items-center gap-3">
    <span className="grid h-10 w-10 shrink-0 place-items-center rounded-[13px] bg-[var(--surface-2)] text-[var(--ink-soft)]"><Icon name={icon} size={18} /></span>
    <h2 className="es-card-title min-w-0">{title}</h2>
  </div>;
}
/** The doctor's one-line brief before going in. */
function Brief({ text }: { text: string }) {
  return <div className="es-pop flex items-start gap-2 rounded-2xl bg-[var(--accent-soft)] px-3 py-3 text-[13px] font-medium leading-6 text-[var(--accent-text)]"><Icon name="sparkle" size={16} className="mt-1 shrink-0" /><span dir="auto">{text}</span></div>;
}
function Avatar({ text, soft = false }: { text: string; soft?: boolean }) {
  return <span className={`grid h-11 w-11 shrink-0 place-items-center rounded-2xl font-semibold ${soft ? "bg-[var(--surface-2)] text-sm text-[var(--ink-soft)]" : "bg-[var(--accent)] text-base text-[var(--accent-ink)]"}`}>{text}</span>;
}

function ContextCard({ ctx, loading, products, onPresent, doctorId, onSame, already, onChanged }: { ctx: VisitContext | null; loading: boolean; products: Array<{ id: string; name: string }>; onPresent: (id: string) => void; doctorId: string; onSame: (ids: string[]) => void; already: string[]; onChanged: () => void }) {
  if (loading && !ctx) return <div className="es-card space-y-2">{[0, 1, 2].map(i => <div key={i} className="es-shimmer h-5 rounded-lg" />)}</div>;
  if (!ctx) return null;
  const last = ctx.history[0];
  // the same overdue rule as lib/my-alerts: class A from A_UNVISITED_DAYS days on, the others after 30 ÷ visits a month
  const isA = String(ctx.doctor.classification || "").trim().toUpperCase() === "A";
  const gap = isA ? A_UNVISITED_DAYS : ctx.doctor.visits_per_month ? Math.ceil(30 / ctx.doctor.visits_per_month) : null;
  const late = gap !== null && ctx.daysSince !== null && (isA ? ctx.daysSince >= gap : ctx.daysSince > gap);
  const name = (id: string) => products.find(p => p.id === id)?.name || "";
  return (
    <section className="es-card es-card-in space-y-3">
      <h2 className="es-card-title flex items-center gap-2"><Icon name="sparkle" size={17} className="text-[var(--accent-text)]" />قبل الدخول</h2>
      {ctx.brief && <Brief text={ctx.brief} />}
      <div className="grid grid-cols-2 gap-2">
        <div className={`rounded-2xl p-3 ${late ? "bg-[color-mix(in_oklab,var(--danger)_12%,var(--surface))]" : "bg-[var(--surface-2)]"}`}><div className="text-[11.5px] text-[var(--muted)]">آخر زيارة</div><div className={`text-lg font-medium ${late ? "text-[var(--danger)]" : "text-[var(--ink)]"}`}>{ctx.daysSince === null ? "أول زيارة" : ctx.daysSince === 0 ? "اليوم" : `منذ ${ctx.daysSince} يوم`}</div>{gap ? <div className="text-[10.5px] text-[var(--muted)]">يُفترض كل {gap} يوم</div> : null}</div>
        <div className="rounded-2xl bg-[var(--surface-2)] p-3"><div className="text-[11.5px] text-[var(--muted)]">الفئة</div><div className="text-lg font-medium text-[var(--ink)]">{ctx.doctor.classification || "—"}{ctx.doctor.classification === "A" ? " · أولوية" : ""}</div></div>
      </div>
      <ClinicHint doctorId={doctorId} />
      {ctx.plan && <div className="rounded-2xl bg-[var(--accent-soft)] p-3 text-sm text-[var(--accent-text)]"><b className="font-medium">في خطة اليوم</b>{ctx.plan.product_name ? ` — ${ctx.plan.product_name}` : ""}{ctx.plan.note ? <div className="mt-1 text-xs text-[var(--muted)]">{ctx.plan.note}</div> : null}</div>}
      {ctx.followups.length > 0 && <ul className="space-y-2">{ctx.followups.map(f => <FollowupRow key={f.source + f.id} f={f} today={riyadhToday()} onChanged={onChanged} />)}</ul>}
      {last && <div>
        <div className="mb-1.5 text-sm font-medium text-[var(--ink)]">آخر مرة ({last.mine ? "أنت" : last.rep_name})</div>
        {last.presented.length > 0 && <div className="mb-2 flex flex-wrap gap-1.5">{last.presented.map(p => <Pill key={p.product_id} tone={p.reaction === "interested" ? "ok" : p.reaction === "not_interested" ? "bad" : "mute"}><span dir="auto">{p.name} · {REACTION_LABELS[p.reaction as Reaction] || p.reaction}</span></Pill>)}</div>}
        {last.notes && <div className="line-clamp-3 rounded-2xl bg-[var(--surface-2)] px-3 py-2 text-xs italic leading-5 text-[var(--ink-soft)]" dir="auto">«{last.notes}»</div>}
        {last.presented.some(p => !already.includes(p.product_id)) && <button type="button" onClick={() => onSame(last.presented.map(p => p.product_id))} className="es-btn-soft mt-2 min-h-12 w-full"><Icon name="repeat" size={16} />منتجات المرة السابقة نفسها ({last.presented.length})</button>}
      </div>}
      {ctx.suggested.length > 0 && <div>
        <div className="mb-1.5 text-sm font-medium text-[var(--ink)]">اقتراح العرض</div>
        <div className="grid grid-cols-2 gap-2">{ctx.suggested.map((id, i) => <button key={id} type="button" onClick={() => onPresent(id)} className={`min-h-12 rounded-2xl px-3 text-sm font-medium transition ${i === 0 ? "bg-[var(--accent)] text-[var(--accent-ink)] hover:brightness-105" : "bg-[var(--surface-2)] text-[var(--ink)] hover:bg-[var(--surface-3)]"}`} dir="auto">{name(id)}</button>)}</div>
      </div>}
      {ctx.history.length > 1 && <details className="text-xs"><summary className="cursor-pointer font-medium text-[var(--ink)]">سجل الزيارات ({ctx.history.length})</summary>
        <div className="mt-2 space-y-1.5">{ctx.history.slice(1).map(h => <div key={h.id} className="rounded-xl bg-[var(--surface-2)] p-2"><div className="text-[11px] text-[var(--muted)]">{new Intl.DateTimeFormat("ar-EG-u-nu-latn", { day: "numeric", month: "short", timeZone: "Asia/Riyadh" }).format(new Date(h.visited_at))} · {h.rep_name}</div><div className="line-clamp-2 text-[var(--ink-soft)]" dir="auto">{h.notes}</div></div>)}</div>
      </details>}
    </section>
  );
}

/** After saving: the next check-in still waiting for its visit, else the next doctor of the plan (or the one most in need of a visit). */
function SuccessScreen({ visitId, doctor, doctorId, next: planNext, pending, onNew }: { visitId: string | null; doctor: string; doctorId: string; next: TodayItem | null; pending: Checkin | null; onNew: () => void }) {
  const [near, setNear] = useState<{ doctor_id: string; doctor_name: string; clinic_name: string; reason: string } | null>(null);
  useEffect(() => { if (planNext || pending) return; fetch(`/api/my/next-doctor?after=${doctorId}`).then(r => r.ok ? r.json() : null).then(j => j?.next && setNear(j.next)).catch(() => {}); }, [planNext, pending, doctorId]);
  const next = pending ? { doctor_id: pending.doctor_id, doctor_name: pending.doctor_name, sub: `حضور ${hm(pending.at)}`, product_id: null }
    : planNext ? { doctor_id: planNext.doctor_id, doctor_name: planNext.doctor_name, sub: [planNext.clinic_name, planNext.product_name].filter(Boolean).join(" · "), product_id: planNext.product_id }
    : near ? { doctor_id: near.doctor_id, doctor_name: near.doctor_name, sub: [near.clinic_name, near.reason].filter(Boolean).join(" · "), product_id: null } : null;
  return (
    <div className="mx-auto mt-6 max-w-md space-y-5 text-center">
      <div className="mx-auto grid h-24 w-24 animate-[pop_.45s_ease-out] place-items-center rounded-full bg-[var(--accent-soft)] text-[var(--accent-text)]"><Icon name="check" size={44} /></div>
      <div><div className="text-2xl font-semibold text-[var(--ink)]">سُجّلت الزيارة</div><div className="mt-1 text-sm text-[var(--muted)]" dir="auto">{doctor}</div></div>
      {visitId && <VisitClinicDoctors visitId={visitId} />}
      {next ? <div className="es-card text-right">
        <p className="text-xs font-medium text-[var(--accent-text)]">{pending ? "بانتظار الإكمال" : planNext ? "الزيارة التالية في خطتك" : "الأكثر حاجة إلى زيارة"}</p>
        <p className="mt-1 font-medium text-[var(--ink)]" dir="auto">{next.doctor_name}</p>
        {next.sub && <p className="text-sm text-[var(--muted)]" dir="auto">{next.sub}</p>}
        <a href={`/visits/new?doctorId=${next.doctor_id}${next.product_id ? `&productId=${next.product_id}` : ""}`} className="es-btn-accent mt-3 min-h-12 w-full">{pending ? "أكمل الزيارة" : "ابدأ الزيارة"}</a>
      </div> : <Link href="/plans" className="es-btn-accent w-full"><Icon name="plans" size={17} />خطتي</Link>}
      <div className="grid grid-cols-3 gap-2">
        <button type="button" onClick={onNew} className="es-btn-soft min-h-12 !bg-[var(--surface)] hover:!bg-[var(--surface-3)]">زيارة جديدة</button>
        <Link href="/" className="grid min-h-12 place-items-center rounded-2xl bg-[var(--surface)] text-sm font-semibold text-[var(--ink)]">الرئيسية</Link>
        {doctorId ? <Link href={`/doctors/${doctorId}`} className="grid min-h-12 place-items-center rounded-2xl bg-[var(--surface)] text-sm font-semibold text-[var(--ink)]">صفحة الطبيب</Link>
          : <Link href="/visits" className="grid min-h-12 place-items-center rounded-2xl bg-[var(--surface)] text-sm font-semibold text-[var(--ink)]">زياراتي</Link>}
      </div>
      <style>{`@keyframes pop{0%{transform:scale(.4);opacity:0}70%{transform:scale(1.1)}100%{transform:scale(1);opacity:1}}`}</style>
    </div>
  );
}
