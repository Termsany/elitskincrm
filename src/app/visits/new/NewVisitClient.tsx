"use client";
import { useState, useMemo, useEffect, useRef, useCallback } from "react";
import { useRouter } from "next/navigation";
import { createPortal } from "react-dom";
import Link from "next/link";
import { useToast } from "@/components/Toast";
import DetailingPresenter from "@/components/detailing/DetailingPresenter";
import type { DetailProduct, PresenterResult } from "@/components/detailing/types";
import { BrochureCover } from "@/components/detailing/BrochureViewer";
import { brochureUrl } from "@/components/detailing/pdf";
import ClinicHint from "./ClinicHint";
import { FollowupRow } from "@/components/FollowupRow";
import VoiceNote from "./VoiceNote";
import EntryTabs from "./EntryTabs";
import CompetitorBox from "./CompetitorBox";
import { collectCompetitors, emptyCompetitorRow, type CompetitorRow } from "@/lib/competitors-core";
import type { CatalogOption } from "@/lib/competitors";
import { OBJECTIONS, POSITIVES, ruleInsights } from "@/lib/visit-insights-rules";

import { PURPOSE_LABELS, REACTION_LABELS, collectSampleItems, type Reaction, type SamplePurpose, type SampleRow } from "@/lib/visit-entry";
import { ensureIdempotencyKey, flushVisits, queuedVisit, readList, QUEUE_KEY, FAILED_KEY, SESSION_EXPIRED, type QueuedVisit, type FailedVisit } from "@/lib/idempotency-queue";
import { riyadhToday, addDays } from "@/lib/fmt";
import { Icon } from "@/components/Icon";
import { AREA, FIELD, Pill, TONE } from "@/components/ui";

type Doctor = { id:string; name:string; clinic_name:string; city:string; classification?: string|null };
type Product = { id:string; name:string };
type Presented = { productId:string; reaction:Reaction };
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

export default function NewVisitClient({ doctors, products, myProductIds, role, competitorCatalog, initialDoctorId="", initialProductId="", initialPresented=[] }: { doctors: Doctor[]; products: Product[]; myProductIds: string[]; role: string; competitorCatalog: CatalogOption[]; initialDoctorId?:string; initialProductId?:string; initialPresented?: Presented[] }) {const toast=useToast();
  const router = useRouter();
  const initialDoctor=doctors.find(d=>d.id===initialDoctorId);
  const [doctorId, setDoctorId] = useState(initialDoctor?.id||"");
  const [q, setQ] = useState(initialDoctor?`${initialDoctor.name} · ${initialDoctor.clinic_name}`:"");
  const [notes, setNotes] = useState("");
  const [status, setStatus] = useState("completed");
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
  const [sampleMode, setSampleMode] = useState<"yes"|"no">("no");
  const [compRows, setCompRows] = useState<CompetitorRow[]>([]); const [compOpen, setCompOpen] = useState(false);
  const compState = collectCompetitors(compRows);
  /** The «منافس» objection (a result tap or the notes) opens the competitor section with an empty row. */
  const openCompetitors = useCallback(() => { setCompOpen(true); setCompRows(r => r.length ? r : [emptyCompetitorRow()]); }, []);
  const [orderRows, setOrderRows] = useState<Record<string, number>>({});
  const [sampleRows, setSampleRows] = useState<SampleRow[]>([]);
  const [err, setErr] = useState<string|null>(null);
  const [loading, setLoading] = useState(false);
  const [gps, setGps]=useState<{lat:number; lng:number; accuracy_m:number}|null>(null);
  const [gpsStatus,setGpsStatus]=useState("لم يتم التقاط الموقع بعد");
  const [gpsLoading,setGpsLoading]=useState(false);
  const [followUpAt,setFollowUpAt]=useState(""); const [followUpNote,setFollowUpNote]=useState("");
  const [offlineQueued,setOfflineQueued]=useState(0);
  const [failedVisits,setFailedVisits]=useState<FailedVisit[]>([]);
  const [queueNote,setQueueNote]=useState<string|null>(null);
  const [files, setFiles] = useState<AttachItem[]>([]);
  const [savedVisitId, setSavedVisitId] = useState<string|null>(null);
  const [done, setDone] = useState(false);
  const [idempotencyKey] = useState(() => crypto.randomUUID());
  const fileCounter = useRef(0);
  const filesRef = useRef<AttachItem[]>([]);
  const syncingQueue=useRef(false);

  useEffect(() => { filesRef.current = files; }, [files]);
  useEffect(() => () => { filesRef.current.forEach((item) => { if (item.preview) URL.revokeObjectURL(item.preview); }); }, []);

  // Auto GPS on mount (with permission)
  useEffect(()=>{
    if(!navigator.geolocation) return;
    setGpsLoading(true);
    navigator.geolocation.getCurrentPosition((pos)=>{
      setGps({lat:pos.coords.latitude, lng:pos.coords.longitude, accuracy_m: pos.coords.accuracy});
      setGpsStatus(`تم تلقائيا: ${pos.coords.latitude.toFixed(5)}, ${pos.coords.longitude.toFixed(5)} (±${Math.round(pos.coords.accuracy)}م)`);
      setGpsLoading(false);
    }, ()=>{ setGpsStatus("اضغط تحديد موقعي لتسجيل الموقع"); setGpsLoading(false); }, { enableHighAccuracy:true, timeout:8000, maximumAge:60000 });
  },[]);

  const filtered = useMemo(()=>{
    const s = q.trim().toLowerCase();
    if (!s) return doctors.slice(0, 8);
    return doctors.filter(d => `${d.name} ${d.clinic_name} ${d.city}`.toLowerCase().includes(s)).slice(0, 8);
  }, [q, doctors]);


  function captureGps(){
    if(!navigator.geolocation){ setGpsStatus("المتصفح لا يدعم GPS"); return; }
    setGpsLoading(true); setGpsStatus("جاري تحديد الموقع...");
    navigator.geolocation.getCurrentPosition((pos)=>{
      setGps({lat:pos.coords.latitude, lng:pos.coords.longitude, accuracy_m: pos.coords.accuracy});
      setGpsStatus(`تم: ${pos.coords.latitude.toFixed(5)}, ${pos.coords.longitude.toFixed(5)} (±${Math.round(pos.coords.accuracy)}م)`);
      setGpsLoading(false);
    }, (err)=> {setGpsStatus("فشل: " + err.message); setGpsLoading(false);}, { enableHighAccuracy:true, timeout:10000 });
  }

  const readQueue=()=>readList<QueuedVisit>(localStorage.getItem(QUEUE_KEY));
  const readFailed=()=>readList<FailedVisit>(localStorage.getItem(FAILED_KEY));
  function queueOffline(payload:Record<string,unknown>){
    const arr=readQueue();
    arr.push(queuedVisit(payload, new Date(), doctors.find(d=>d.id===payload.doctorId)?.name));
    localStorage.setItem(QUEUE_KEY, JSON.stringify(arr));
    setOfflineQueued(arr.length);
  }
  const flushQueue=useCallback(async()=>{
    if(syncingQueue.current)return;
    const arr=readQueue();
    if(!arr.length){setOfflineQueued(0);return;}
    syncingQueue.current=true;
    let result;
    try{
      result=await flushVisits(arr, async(payload)=>{
        const r=await fetch("/api/visits",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify(payload)});
        return { status:r.status, redirected:r.redirected, body:await r.json().catch(()=>null) };
      });
    }finally{syncingQueue.current=false;}
    // re-read: a visit may have been queued while this round was running
    const sent=arr.length-result.remaining.length;
    const remaining=readQueue().slice(sent);
    localStorage.setItem(QUEUE_KEY,JSON.stringify(remaining));
    setOfflineQueued(remaining.length);
    if(result.failed.length){ const failed=[...readFailed(),...result.failed].slice(-50); localStorage.setItem(FAILED_KEY,JSON.stringify(failed)); setFailedVisits(failed); }
    setQueueNote(result.stopped==="auth"?SESSION_EXPIRED:null);
    if(result.synced)toast(`تمت مزامنة ${result.synced} زيارة`,"success");
    if(result.failed.length)toast(`تعذر رفع ${result.failed.length} زيارة — راجع القائمة أعلى الصفحة`,"error");
    if(result.stopped==="auth")toast(SESSION_EXPIRED,"error");
    if(result.synced>0&&remaining.length===0&&!result.failed.length&&!readFailed().length){router.push("/visits");router.refresh();}
    // eslint-disable-next-line react-hooks/exhaustive-deps
    },[router]);
  function retryFailed(i:number){
    const failed=readFailed(); const item=failed[i]; if(!item)return;
    failed.splice(i,1); localStorage.setItem(FAILED_KEY,JSON.stringify(failed)); setFailedVisits(failed);
    const q=readQueue(); q.push({ payload:item.payload, at:item.at, ...(item.doctor?{doctor:item.doctor}:{}) }); localStorage.setItem(QUEUE_KEY,JSON.stringify(q)); setOfflineQueued(q.length);
    void flushQueue();
  }
  function dropFailed(i:number){
    const failed=readFailed(); failed.splice(i,1); localStorage.setItem(FAILED_KEY,JSON.stringify(failed)); setFailedVisits(failed);
  }
  useEffect(()=>{ try{ setOfflineQueued(readQueue().length); setFailedVisits(readFailed()); }catch{} if(navigator.onLine) void flushQueue(); },[flushQueue]);
  useEffect(()=>{const onOnline=()=>{void flushQueue()};window.addEventListener("online",onOnline);return()=>window.removeEventListener("online",onOnline)},[flushQueue]);

  function togglePresented(productId: string) {
    setPresented((prev) => prev.some((x) => x.productId === productId) ? prev.filter((x) => x.productId !== productId) : [...prev, { productId, reaction: "neutral" }]);
    setSampleRows((prev) => prev.filter((x) => x.productId !== productId));
  }
  function setReaction(productId: string, reaction: Reaction) {
    setPresented((prev) => prev.map((x) => x.productId === productId ? { ...x, reaction } : x));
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
    setErr(`تم حفظ الزيارة، لكن تعذر رفع ${failed} ملف. أعد المحاولة أو تابع دون الملفات.`);
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (loading) return;
    setErr(null);
    if (savedVisitId) { setLoading(true); try { await uploadPending(savedVisitId); } finally { setLoading(false); } return; }
    if (!doctorId) { setErr("اختر الطبيب والعيادة أولا"); return; }
    if (effNotes.trim().length < 10) { setErr("الملاحظات مطلوبة (10 أحرف على الأقل) — اكتب نتيجة الزيارة"); return; }
    const collected = collectSampleItems(sampleMode, sampleRows);
    if (collected.error) { setErr(collected.error); return; }
    if (compState.error) { setCompOpen(true); setErr(compState.error); return; }
    setLoading(true);
    let payload: Record<string,unknown> = {
      doctorId, notes: effNotes, status,
      idempotencyKey,
      presentedProducts: presented,
      sampleItems: collected.items,
      orderItems: Object.entries(orderRows).filter(([, n]) => n > 0).map(([productId, quantity]) => ({ productId, quantity })),
    };
    if(gps){ payload.lat=gps.lat; payload.lng=gps.lng; payload.accuracy_m=gps.accuracy_m; }
    if(followUpAt) payload.follow_up_at=followUpAt;
    if(followUpNote) payload.follow_up_note=followUpNote;
    if(compState.items.length) payload.competitors=compState.items;
    payload = ensureIdempotencyKey(payload, () => crypto.randomUUID());
    let responseReceived = false;
    let serverRejected = false;
    try{
      const res = await fetch("/api/visits", { method:"POST", headers:{ "content-type":"application/json" }, body: JSON.stringify(payload) });
      responseReceived = true;
      let j: { id?: unknown; error?: unknown } | null = null;
      try { j = await res.json(); } catch { if (res.ok) throw new Error("تعذر قراءة استجابة الحفظ"); }
      const responseId = (j as { id?: unknown } | null)?.id;
      if (res.ok && (typeof responseId !== "string" || !responseId.trim())) throw new Error("invalid save response");
      if (!res.ok) { serverRejected = true; throw new Error(j?.error ? (typeof j.error==="string"? j.error : JSON.stringify(j.error)) : "فشل الحفظ"); }
      const visitId = String((j as { id?: unknown }).id);
      setSavedVisitId(visitId);
      if (filesRef.current.length) await uploadPending(visitId);
      else { setDone(true); }
    }catch(err: unknown){
      if(!serverRejected && (!navigator.onLine || !responseReceived || String(err).includes("Failed to fetch") || String(err).includes("تعذر قراءة استجابة الحفظ") || String(err).includes("invalid save response"))){
        queueOffline(payload);
        setErr(filesRef.current.length
          ? "لا يوجد اتصال — حُفظت الزيارة محليا وستُرفع تلقائيا عند عودة الاتصال. الملفات المرفقة لن تُرفع تلقائيا، أضفها لاحقا من صفحة الزيارات."
          : "لا يوجد اتصال — تم حفظ الزيارة محليا وسيتم رفعها تلقائيا عند عودة الاتصال");
      } else {
        setErr(err instanceof Error? err.message: String(err));
      }
    } finally { setLoading(false); }
  }

  // ───────────── smart context, today's plan, catalog ─────────────
  const [mode, setMode] = useState<"phone" | "tablet" | "desktop">("desktop");
  const [wide, setWide] = useState(false);
  useEffect(() => { const f = () => { setMode(window.innerWidth < 1024 ? "phone" : "desktop"); setWide(window.innerWidth >= 768); }; f(); window.addEventListener("resize", f); return () => window.removeEventListener("resize", f); }, []);
  const [wiz, setWiz] = useState(initialDoctor ? 1 : 0);
  const [outcome, setOutcome] = useState(""); const [fuLabel, setFuLabel] = useState(""); const [fuCustom, setFuCustom] = useState(false);
  const [notesTouched, setNotesTouched] = useState(false); const [samplesYes, setSamplesYes] = useState(false);
  const [ctx, setCtx] = useState<VisitContext | null>(null);
  const [ctxN, setCtxN] = useState(0);
  const [ctxLoading, setCtxLoading] = useState(false);
  const [todayPlan, setTodayPlan] = useState<TodayItem[]>([]);
  useEffect(() => {
    const t = riyadhToday();
    fetch(`/api/agenda?from=${t}&to=${t}`).then(r => r.ok ? r.json() : null).then(j => j && setTodayPlan((j.plan || []).map((p: Record<string, unknown>) => ({ id: String(p.id), doctor_id: String(p.doctor_id), doctor_name: String(p.doctor_name), clinic_name: String(p.clinic_name || ""), product_id: p.product_id ? String(p.product_id) : null, product_name: p.product_name ? String(p.product_name) : null, done: !!p.visit_id })))).catch(() => {});
    fetch("/api/products/catalog").then(r => r.ok ? r.json() : null).then(j => j && setCatalog(j.products)).catch(() => {});
  }, [setCatalog]);
  useEffect(() => {
    if (!doctorId) { setCtx(null); return; }
    let alive = true; setCtxLoading(true);
    fetch(`/api/visits/context?doctorId=${doctorId}`).then(r => r.ok ? r.json() : null).then(j => { if (alive) setCtx(j); }).catch(() => {}).finally(() => alive && setCtxLoading(false));
    return () => { alive = false; };
  }, [doctorId, ctxN]);
  useEffect(() => { setSampleMode(sampleRows.some(r => r.quantity > 0) ? "yes" : "no"); }, [sampleRows, setSampleMode]);

  function pickDoctor(id: string, productId?: string | null) {
    const d = doctors.find(x => x.id === id); if (!d) return;
    setDoctorId(id); setQ(`${d.name} · ${d.clinic_name}`);
    if (mode === "phone") window.setTimeout(() => setWiz(1), 320);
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
  const addNote = (t: string) => setNotes(n => (n.trim() ? `${n.trim()}${/[.!؟?،,]$/.test(n.trim()) ? "" : "."} ` : "") + t);

  const selectedDoctor = doctors.find(d => d.id === doctorId);
  // phone flow: the notes write themselves from the answers until the rep edits them
  const autoText = (() => {
    const parts: string[] = [];
    if (presented.length) parts.push(`شرحت ${presented.map(x => `${products.find(p => p.id === x.productId)?.name || ""} (${REACTION_LABELS[x.reaction]})`).join("، ")}`);
    const o = OUTCOMES.find(x => x.id === outcome); if (o) parts.push(o.note);
    const sq = sampleRows.reduce((a, x) => a + (x.quantity > 0 ? x.quantity : 0), 0); if (sq) parts.push(`قدّمت ${sq} عينة`);
    const oq = Object.entries(orderRows).filter(([, n]) => n > 0); if (oq.length) parts.push(`طلب ${oq.map(([id, n]) => `${products.find(p => p.id === id)?.name || ""} ×${n}`).join("، ")}`);
    if (followUpAt) parts.push(`متابعة ${fuLabel || followUpAt}`);
    return parts.length ? `${parts.join(". ")}.` : "";
  })();
  const effNotes = mode === "phone" && !notesTouched ? autoText : notes;
  const notesLen = effNotes.trim().length;
  const notesOk = notesLen >= 10;
  const sampleState = collectSampleItems(sampleRows.some(r => r.quantity > 0) ? "yes" : "no", sampleRows);
  const sampleInvalid = !!sampleState.error;
  const locked = !!savedVisitId;
  const productsView = useMemo(() => {
    const cat = new Map((catalog || []).map(p => [p.id, p]));
    const sug = ctx?.suggested || [];
    return [...products].sort((a, b) => (sug.indexOf(a.id) + 1 || 99) - (sug.indexOf(b.id) + 1 || 99) || Number(myProductIds.includes(b.id)) - Number(myProductIds.includes(a.id)) || a.name.localeCompare(b.name))
      .map(p => ({ ...p, cat: cat.get(p.id), suggested: sug.includes(p.id) }));
  }, [products, catalog, ctx, myProductIds]);
  const checks = [
    { ok: !!doctorId, label: "الطبيب" },
    { ok: presented.length > 0, label: "المنتجات المشروحة", optional: true },
    { ok: !sampleInvalid, label: "العينات" },
    { ok: notesOk, label: "الملاحظات" },
    { ok: !!gps, label: "الموقع", optional: true },
  ];
  const canSave = !loading && (locked || (!!doctorId && notesOk && !sampleInvalid && !compState.error));

  const riyadhDay = riyadhToday();
  const planDone = todayPlan.filter(t => t.done).length;
  const nextPlan = todayPlan.find(t => !t.done && t.doctor_id !== doctorId) || null;
  const planIds = useMemo(() => new Set(todayPlan.filter(t => !t.done).map(t => t.doctor_id)), [todayPlan]);
  const listDoctors = useMemo(() => q.trim() ? filtered : [...doctors].sort((a, b) => Number(planIds.has(b.id)) - Number(planIds.has(a.id))).slice(0, 8), [q, filtered, doctors, planIds]);
  const [online, setOnline] = useState(true);
  useEffect(() => { const f = () => setOnline(navigator.onLine); f(); window.addEventListener("online", f); window.addEventListener("offline", f); return () => { window.removeEventListener("online", f); window.removeEventListener("offline", f); }; }, []);
  const detect = useMemo(() => notesLen >= 6 ? ruleInsights(notes, riyadhDay) : null, [notes, notesLen, riyadhDay]);
  const [detectOff, setDetectOff] = useState("");
  const competitorNoted = !!detect?.objections.includes("competitor");
  useEffect(() => { if (competitorNoted) openCompetitors(); }, [competitorNoted, openCompetitors]);
  const sampleTotal = sampleState.items.reduce((a, x) => a + x.quantity, 0);

  if (done) return <SuccessScreen doctor={selectedDoctor?.name || ""} doctorId={doctorId} next={nextPlan} onNew={() => { window.location.href = "/visits/new"; }} />;

  const phone = mode === "phone";
  const eyebrow = (n: number) => phone && n === 1 ? "الخطوة 1" : undefined;

  // ───────────── 1 · doctor ─────────────
  const doctorSection = selectedDoctor ? (
    <Card>
      <div className="flex items-center gap-3">
        <Avatar text={ctx?.doctor.classification || selectedDoctor.classification || selectedDoctor.name.slice(0, 1)} />
        <div className="min-w-0 flex-1"><div className="text-[11.5px] font-medium text-[var(--accent-text)]">{eyebrow(1) || "الطبيب"}</div><div className="truncate text-lg font-semibold text-[var(--ink)]" dir="auto">{selectedDoctor.name}</div><div className="truncate text-xs text-[var(--muted)]" dir="auto">{[ctx?.doctor.specialty, selectedDoctor.clinic_name, selectedDoctor.city].filter(Boolean).join(" · ")}</div></div>
        {ctx?.doctor.phone && <a href={`tel:${String(ctx.doctor.phone).replace(/\s/g, "")}`} className="es-iconbtn !h-11 !w-11" title="اتصال" aria-label="اتصال"><Icon name="phone" size={18} /></a>}
        {!locked && <button type="button" onClick={() => { setDoctorId(""); setQ(""); }} className="rounded-xl px-2 py-2 text-xs font-medium text-[var(--accent-text)] hover:text-[var(--danger)]">تغيير</button>}
      </div>
    </Card>
  ) : (<>
    <Card>
      <Title eyebrow={eyebrow(1)} title="من ستزور اليوم؟" icon="search" />
      <label className="relative block"><Icon name="search" size={18} className="pointer-events-none absolute right-4 top-1/2 -translate-y-1/2 text-[var(--muted)]" />
        <input value={q} onChange={e => { setQ(e.target.value); }} placeholder="ابحث باسم الطبيب أو العيادة أو المدينة" aria-label="بحث عن طبيب"
          className={`${FIELD} !min-h-14 !pr-11 !text-base`} /></label>
      {todayPlan.length > 0 && <div className="mt-4">
        <div className="mb-2 text-sm font-medium text-[var(--ink)]">خطة اليوم <span className="text-xs font-normal text-[var(--muted)]">· {planDone} من {todayPlan.length}</span></div>
        <div className="-mx-1 flex gap-2 overflow-x-auto px-1 pb-1">{todayPlan.map(t => { const isNext = nextPlan?.id === t.id; return (
          <button key={t.id} type="button" onClick={() => pickDoctor(t.doctor_id, t.product_id)} disabled={t.done}
            className={`shrink-0 rounded-full px-3 py-2 text-xs font-medium transition ${t.done ? "bg-[var(--surface-2)] text-[var(--muted)]" : isNext ? "bg-[var(--accent-soft)] text-[var(--ink)] ring-1 ring-[var(--accent-strong)]" : "bg-[var(--surface-2)] text-[var(--ink)] hover:bg-[var(--surface-3)]"}`}>
            <span dir="auto" className="inline-flex items-center gap-1">{t.done && <Icon name="check" size={12} />}{isNext && !t.done ? "التالية · " : ""}{t.doctor_name}</span>{t.product_name && !t.done ? <span className="font-normal text-[var(--muted)]"> · {t.product_name}</span> : null}</button>); })}</div>
      </div>}
    </Card>
    <Card>
      <div className="mb-2 flex items-center justify-between"><h2 className="es-card-title">{q.trim() ? "نتائج البحث" : "أطباؤك"}</h2>{!q.trim() && planIds.size > 0 && <span className="text-[11px] text-[var(--muted)]">أطباء خطتك أولًا</span>}</div>
      <div className="flex flex-col gap-1">{listDoctors.map(d => (
        <button key={d.id} type="button" onClick={() => pickDoctor(d.id)} className="flex min-h-16 items-center gap-3 rounded-2xl p-2 text-right transition hover:bg-[var(--surface-2)]">
          <Avatar soft text={d.name.replace(/^(د|dr)\.?\s*/i, "").slice(0, 2).toUpperCase()} />
          <span className="min-w-0 flex-1"><span className="block truncate font-medium text-[var(--ink)]" dir="auto">{d.name}</span><span className="block truncate text-xs text-[var(--muted)]" dir="auto">{[d.clinic_name, d.city].filter(Boolean).join(" · ")}</span></span>
          {planIds.has(d.id) && <Pill tone="ok">في الخطة</Pill>}
          {d.classification && <span className="grid h-7 w-7 place-items-center rounded-[9px] bg-[var(--surface-2)] text-[11px] font-bold text-[var(--ink-soft)]">{String(d.classification).toUpperCase()}</span>}
        </button>))}
        {!listDoctors.length && <div className="rounded-2xl bg-[var(--surface-2)] p-4 text-center text-sm text-[var(--muted)]">لا توجد نتائج</div>}
      </div>
    </Card>
  </>);

  const samePresented = (ids: string[]) => { const ok = ids.filter(id => products.some(p => p.id === id)); setPresented(prev => [...prev, ...ok.filter(id => !prev.some(x => x.productId === id)).map(productId => ({ productId, reaction: "neutral" as Reaction }))]); if (ok.length) toast(`أُضيف ${ok.length} منتج كما في المرة السابقة`, "success"); };
  const contextCard = doctorId ? <ContextCard ctx={ctx} loading={ctxLoading} products={products} onPresent={presentFrom} doctorId={doctorId} onSame={samePresented} already={presented.map(x => x.productId)} onChanged={() => setCtxN(n => n + 1)} /> : null;

  // ───────────── 2 · offer ─────────────
  const productsSection = (<>
    <section className="es-card es-hero es-card-in">
      {phone && <p className="text-xs font-medium text-[var(--accent-text)]">{eyebrow(2)}</p>}
      <h2 className="es-card-title !text-xl">العرض على الطبيب</h2>
      <button type="button" onClick={() => void presentFrom()} disabled={locked} className="es-btn-accent mt-4 min-h-14 w-full !text-base disabled:opacity-50"><Icon name="library" size={18} />ابدأ العرض للطبيب</button>
    </section>
    <Card>
      <Title title="المنتجات" icon="products" />
      <div className={`grid gap-3 ${phone ? "grid-cols-2" : "grid-cols-2 xl:grid-cols-3"}`}>
        {productsView.map(p => {
          const sel = presented.find(x => x.productId === p.id); const row = sampleRows.find(x => x.productId === p.id); const qty = row?.quantity || 0;
          const b = p.cat?.brochures?.[0];
          return (
            <div key={p.id} className={`flex flex-col overflow-hidden rounded-2xl transition-all ${sel ? "bg-[var(--accent-soft)] ring-2 ring-[var(--accent-strong)]" : "bg-[var(--surface-2)]"}`}>
              <button type="button" onClick={() => togglePresented(p.id)} aria-pressed={!!sel} className="flex-1 p-3 text-right">
                <div className="flex items-start justify-between gap-1">
                  <div className="relative h-12 w-12 shrink-0 overflow-hidden rounded-xl bg-[var(--surface-2)]" style={{ background: p.cat?.color || "var(--accent-soft)" }}>
                    {b ? <BrochureCover url={brochureUrl(b.id)} mime={b.mime} className="h-full w-full bg-[var(--surface)]" /> : !p.cat?.image_available ? <div className={`grid h-full w-full place-items-center text-sm font-semibold ${p.cat?.color ? "text-white" : "text-[var(--ink)]"}`}>{p.name.slice(0, 2).toUpperCase()}</div> : <ProductThumb id={p.id} name={p.name} />}
                    {sel && <span className="absolute inset-0 grid place-items-center bg-[color-mix(in_oklab,var(--accent)_70%,transparent)] text-[var(--accent-ink)]"><Icon name="check" size={20} /></span>}
                  </div>
                  <div className="flex flex-col items-end gap-1">{p.suggested && <Pill tone="warn">مقترح</Pill>}{myProductIds.includes(p.id) && <Pill tone="ok">منتجي</Pill>}</div>
                </div>
                <div className="mt-3 truncate text-base font-medium text-[var(--ink)]" dir="auto">{p.name}</div>
                <div className="mt-0.5 line-clamp-2 text-[11px] leading-4 text-[var(--muted)]">{p.cat?.tagline || PRODUCT_DESC[p.name] || ""}</div>
              </button>
              {p.cat && !sel && <button type="button" onClick={() => void presentFrom(p.id)} className="flex items-center justify-center gap-1.5 bg-[var(--surface-3)] py-2 text-xs font-medium text-[var(--ink)] hover:brightness-95"><Icon name="library" size={14} />عرض البروشور</button>}
              {sel && <div className="space-y-2 p-2.5 pt-0">
                <div className="grid grid-cols-3 gap-1">{(Object.keys(REACTION_LABELS) as Reaction[]).map(v => <button key={v} type="button" onClick={() => setReaction(p.id, v)} aria-pressed={sel.reaction === v} aria-label={REACTION_LABELS[v]}
                  className={`min-h-10 rounded-xl px-1 text-[11px] font-medium transition ${sel.reaction === v ? RX_ON[v] : "bg-[var(--surface)] text-[var(--ink-soft)]"}`}>{REACTION_LABELS[v]}</button>)}</div>
                <div className="flex items-center justify-between gap-1 text-xs font-medium text-[var(--ink-soft)]"><span>العينات</span><span className="flex items-center gap-1.5">
                  <button type="button" aria-label="تقليل" onClick={() => updateSample(p.id, { quantity: Math.max(0, qty - 1) })} disabled={!qty} className="grid h-8 w-8 place-items-center rounded-lg bg-[var(--surface)] text-[var(--ink)] disabled:opacity-30">−</button>
                  <b className="w-6 text-center text-sm font-medium tabular-nums text-[var(--ink)]">{qty}</b>
                  <button type="button" aria-label="زيادة" onClick={() => updateSample(p.id, { quantity: Math.min(10000, qty + 1) })} className="grid h-8 w-8 place-items-center rounded-lg bg-[var(--accent)] text-[var(--accent-ink)]">+</button></span></div>
                {qty > 0 && <select value={row?.purpose || ""} onChange={e => updateSample(p.id, { purpose: e.target.value as SamplePurpose })} aria-label="غرض العينة"
                  className={`min-h-9 w-full rounded-lg px-2 text-[11.5px] font-medium ${row?.purpose ? "!bg-[var(--surface)] text-[var(--ink)]" : `!bg-transparent ring-1 ring-[var(--warn)] text-[var(--warn)]`}`}>
                  <option value="">الغرض؟</option>{(Object.keys(PURPOSE_LABELS) as SamplePurpose[]).map(v => <option key={v} value={v}>{PURPOSE_LABELS[v]}</option>)}</select>}
              </div>}
            </div>
          );
        })}
      </div>
      <p className="mt-4 text-center text-sm text-[var(--muted)]">{presented.length ? `عُرض ${presented.length} منتج${sampleTotal ? ` · ${sampleTotal} عينة` : ""}` : "لم تختر منتجات (اختياري)"}</p>
      {sampleInvalid && <div className={`mt-2 rounded-xl p-2 text-xs font-medium ${TONE.warn}`}>{sampleState.error}</div>}
      {presenting && catalog && <DetailingPresenter products={catalog} startId={presenting} doctor={selectedDoctor ? { id: selectedDoctor.id, name: selectedDoctor.name } : null} initialReactions={Object.fromEntries(presented.map(x => [x.productId, x.reaction]))} onClose={presenterClosed} />}
    </Card>
  </>);

  const competitorSection = <CompetitorBox catalog={competitorCatalog} rows={compRows} set={setCompRows} open={compOpen} setOpen={setCompOpen} error={compState.error} />;

  // ───────────── 3 · result ─────────────
  const quick = status === "cancelled" ? ["الطبيب غير موجود", "العيادة مغلقة", "مشغول جدًا — تأجلت الزيارة", "لا يستقبل مناديب"] : ["الطبيب مهتم وطلب تفاصيل أكثر", "طلب عينات إضافية", "سيجرب المنتج مع المرضى", "لديه تحفظ على السعر", "طلب متابعة قريبة", "أكّد حضور الدعوة"];
  const found = detect ? [...detect.objections.map(k => `اعتراض: ${OBJECTIONS[k]}`), ...detect.positives.map(k => POSITIVES[k])] : [];
  const fuSuggest = detect?.follow_up && detect.follow_up.date !== followUpAt && detectOff !== detect.follow_up.date ? detect.follow_up : null;
  const resultSection = (<>
    <Card>
      <Title eyebrow={eyebrow(3)} title="ما نتيجة الزيارة؟" icon="check" />
      <div className="grid grid-cols-3 gap-2">
        {([["completed", "تمت", "check", "bg-[var(--accent)] text-[var(--accent-ink)]"], ["postponed", "تأجلت", "time", "bg-[var(--surface-3)] text-[var(--ink)]"], ["cancelled", "أُلغيت", "x", "bg-[var(--danger)] text-[var(--surface)]"]] as const).map(([v, l, ic, c]) =>
          <button key={v} type="button" onClick={() => setStatus(v)} aria-pressed={status === v} className={`flex min-h-14 items-center justify-center gap-1.5 rounded-2xl text-sm font-medium transition ${status === v ? c : "bg-[var(--surface-2)] text-[var(--ink-soft)] hover:bg-[var(--surface-3)]"}`}><Icon name={ic} size={16} />{l}</button>)}
      </div>
    </Card>
    <Card>
      <div className="mb-2 flex items-center justify-between"><label htmlFor="visit-notes" className="es-card-title">ملاحظات الزيارة <span className="text-[var(--danger)]">*</span></label>
        <Pill tone={notesOk ? "ok" : "bad"}>{notesOk ? <Icon name="check" size={12} /> : `متبقٍ ${Math.max(0, 10 - notesLen)} حرف`}</Pill></div>
      <div className="relative">
        <textarea id="visit-notes" value={notes} onChange={e => setNotes(e.target.value)} rows={phone ? 5 : 5} placeholder="اكتب ما حدث باختصار… أو اضغط الميكروفون وتحدّث"
          className={`${AREA} min-h-32 resize-none !pl-16 !text-base !leading-7`} />
        <div className="absolute bottom-3 left-3"><VoiceNote compact onText={t => setNotes(n => (n.trim() ? `${n.trim()} ` : "") + t)} /></div>
      </div>
      <div className="mt-3 flex flex-wrap gap-1.5">{quick.map(t => <button key={t} type="button" onClick={() => addNote(t)} className="min-h-10 rounded-full bg-[var(--surface-2)] px-3 text-xs font-medium text-[var(--ink-soft)] transition hover:bg-[var(--surface-3)] active:scale-95">+ {t}</button>)}</div>
      {(found.length > 0 || fuSuggest || detect?.next) && <div className="es-pop mt-4 rounded-2xl bg-[var(--surface-2)] p-3 text-xs font-medium text-[var(--ink-soft)]">
        {found.length > 0 && <div className="flex items-start gap-1.5"><Icon name="sparkle" size={14} className="mt-0.5 shrink-0 text-[var(--accent-text)]" />رُصد: {found.join(" · ")}</div>}
        {detect?.next && <div className="mt-1 text-[var(--accent-text)]">الخطوة التالية: {detect.next}</div>}
        {fuSuggest && <div className="mt-2 flex items-center justify-between gap-2 rounded-xl bg-[var(--surface)] p-2"><span>متابعة {fuSuggest.reason} ({fuSuggest.date.slice(5).split("-").reverse().join("/")})</span>
          <span className="flex shrink-0 gap-1"><button type="button" onClick={() => setFollowUpAt(fuSuggest.date)} className="rounded-lg bg-[var(--accent)] px-3 py-1.5 text-[var(--accent-ink)]">موافق</button><button type="button" onClick={() => setDetectOff(fuSuggest.date)} className="rounded-lg px-3 py-1.5 text-[var(--muted)] hover:text-[var(--ink)]">لا</button></span></div>}
      </div>}
    </Card>
    {competitorSection}
    {status === "completed" && <Card><Title title="طلب" icon="receipt" />{doctorId && <ClinicHint doctorId={doctorId} order />}<OrderBox products={products} first={presented.map(x => x.productId)} rows={orderRows} set={setOrderRows} /></Card>}
    <Card>
      <Title title="المتابعة" icon="repeat" />
      <div className="-mx-1 flex gap-2 overflow-x-auto px-1 pb-1">
        {([["غداً", 1], ["بعد أسبوع", 7], ["بعد أسبوعين", 14], ["بعد شهر", 30]] as const).map(([l, d]) => { const v = fuDate(d); return <button key={l} type="button" onClick={() => setFollowUpAt(followUpAt === v ? "" : v)} aria-pressed={followUpAt === v} className={`min-h-11 shrink-0 rounded-full px-4 text-sm font-medium transition ${followUpAt === v ? "bg-[var(--accent)] text-[var(--accent-ink)]" : "bg-[var(--surface-2)] text-[var(--ink)] hover:bg-[var(--surface-3)]"}`}>{l}</button>; })}
      </div>
      <input type="date" value={followUpAt} onChange={e => setFollowUpAt(e.target.value)} aria-label="تاريخ المتابعة" className={`${FIELD} mt-3 !min-h-12`} />
      {followUpAt && <input value={followUpNote} onChange={e => setFollowUpNote(e.target.value)} placeholder="المطلوب في المتابعة (مثال: توصيل عينات)" aria-label="المطلوب في المتابعة" className={`${FIELD} mt-3 !min-h-12`} />}
    </Card>
  </>);

  // ───────────── 4 · send ─────────────
  const extrasSection = (<>
    <Card>
      <Title eyebrow={eyebrow(4)} title="الموقع والمرفقات" icon="map" />
      <div className={`flex min-h-16 items-center gap-3 rounded-2xl p-3 ${!online ? "bg-[color-mix(in_oklab,var(--warn)_14%,var(--surface))] text-[var(--warn)]" : gps ? "bg-[var(--accent-soft)] text-[var(--accent-text)]" : "bg-[color-mix(in_oklab,var(--warn)_14%,var(--surface))] text-[var(--warn)]"}`}>
        <Icon name={!online ? "warn" : gps ? "check" : "map"} size={20} className="shrink-0" />
        <span className="flex-1 text-sm font-medium">{!online ? "لا يوجد اتصال — ستُحفظ الزيارة على الجهاز وتُرسل تلقائيًا عند عودة الاتصال" : gpsLoading ? "جارٍ تحديد الموقع…" : gps ? `تم تسجيل موقعك · دقة ${Math.round(gps.accuracy_m)}م` : gpsStatus}</span>
        <button type="button" onClick={captureGps} disabled={gpsLoading} className="rounded-xl bg-[var(--surface)] px-3 py-2 text-xs font-medium text-[var(--ink)] hover:bg-[var(--surface-3)]">تحديث</button>
      </div>
    </Card>
    <Card>
      <Title title="مرفقات" icon="file" />
      <div className="grid grid-cols-2 gap-3">
        <label className="flex min-h-16 cursor-pointer items-center justify-center gap-2 rounded-2xl bg-[var(--surface-2)] text-sm font-medium text-[var(--ink)] transition hover:bg-[var(--surface-3)]"><Icon name="upload" size={18} />صورة<input type="file" accept="image/*" capture="environment" className="sr-only" onChange={e => { void addFiles(e.target.files); e.target.value = ""; }} /></label>
        <label className="flex min-h-16 cursor-pointer items-center justify-center gap-2 rounded-2xl bg-[var(--surface-2)] text-sm font-medium text-[var(--ink)] transition hover:bg-[var(--surface-3)]"><Icon name="file" size={18} />ملف<input type="file" accept="image/*,application/pdf" multiple className="sr-only" onChange={e => { void addFiles(e.target.files); e.target.value = ""; }} /></label>
      </div>
      {files.length > 0 && <div className="mt-3 grid grid-cols-3 gap-2 sm:grid-cols-4">{files.map(item => (
        <div key={item.id} className="relative overflow-hidden rounded-xl bg-[var(--surface-2)]">
          <div className="aspect-square bg-[var(--surface-2)]">{item.preview ? /* eslint-disable-next-line @next/next/no-img-element */ <img src={item.preview} alt="" className="h-full w-full object-cover" /> : <div className="grid h-full place-items-center text-xs font-semibold text-[var(--ink-soft)]">PDF</div>}</div>
          {item.state === "uploading" && <div className="absolute inset-x-0 bottom-0 h-1.5 bg-[var(--surface-3)]"><div className="h-full bg-[var(--accent-strong)]" style={{ width: `${item.progress}%` }} /></div>}
          {item.state === "done" && <span className="absolute left-1 top-1 grid h-6 w-6 place-items-center rounded-full bg-[var(--accent-strong)] text-[var(--surface)]"><Icon name="check" size={13} /></span>}
          {item.state === "error" && <div className="absolute inset-x-0 bottom-0 truncate bg-[var(--danger)] p-0.5 text-center text-[10px] text-[var(--surface)]">{item.error || "تعذر"}</div>}
          {item.state !== "uploading" && item.state !== "done" && <button type="button" onClick={() => removeFile(item.id)} className="absolute right-1 top-1 grid h-6 w-6 place-items-center rounded-full bg-[color-mix(in_oklab,var(--ink)_60%,transparent)] text-[var(--surface)]" aria-label="حذف"><Icon name="x" size={13} /></button>}
        </div>))}</div>}
    </Card>
  </>);

  const saveLabel = loading ? "جارٍ الحفظ…" : locked ? "إعادة رفع الملفات" : "حفظ الزيارة";
  const errBox = err && <div role="alert" className={`rounded-2xl p-3 text-sm ${TONE.bad}`}>{err}</div>;
  const summary = (withSave: boolean) => (
    <Card>
      <p className="text-xs font-medium text-[var(--accent-text)]">ملخص الزيارة</p>
      <div className="mt-1 truncate text-lg font-semibold text-[var(--ink)]" dir="auto">{selectedDoctor?.name || "اختر الطبيب أولًا"}</div>
      {selectedDoctor && <div className="truncate text-xs text-[var(--muted)]" dir="auto">{[selectedDoctor.clinic_name, ctx?.doctor.classification ? `فئة ${ctx.doctor.classification}` : ""].filter(Boolean).join(" · ")}</div>}
      <div className="my-3 h-px bg-[var(--surface-3)]" />
      <div className="space-y-2">{checks.map(c => <div key={c.label} className={`flex items-center gap-2 text-sm font-medium ${c.ok ? "text-[var(--accent-text)]" : c.optional ? "text-[var(--muted)]" : "text-[var(--danger)]"}`}>
        <span className={`grid h-5 w-5 place-items-center rounded-full text-[11px] font-bold ${c.ok ? "bg-[var(--accent-strong)] text-[var(--surface)]" : c.optional ? "bg-[var(--surface-3)] text-[var(--muted)]" : "bg-[var(--danger)] text-[var(--surface)]"}`}>{c.ok ? <Icon name="check" size={12} /> : c.optional ? "" : "!"}</span>{c.label}{c.optional && !c.ok ? <span className="text-[11px] font-normal">(اختياري)</span> : null}</div>)}</div>
      {presented.length > 0 && <div className="mt-3 flex flex-wrap gap-1">{presented.map(x => { const p = products.find(y => y.id === x.productId); const s = sampleRows.find(r => r.productId === x.productId)?.quantity || 0; return p && <span key={x.productId} className="rounded-full bg-[var(--surface-2)] px-2 py-0.5 text-[11px] font-medium text-[var(--ink-soft)]" dir="auto">{p.name} · {REACTION_LABELS[x.reaction]}{s ? ` · ${s} عينة` : ""}</span>; })}</div>}
      {followUpAt && <div className="mt-2 flex items-center gap-1.5 text-xs font-medium text-[var(--ink-soft)]"><Icon name="repeat" size={13} />متابعة {followUpAt}</div>}
      {withSave && <div className="mt-4 space-y-2">{errBox}
        <button type="submit" disabled={!canSave} className="es-btn-accent min-h-14 w-full !text-base disabled:opacity-40">{saveLabel}</button>
        {locked && <button type="button" onClick={() => setDone(true)} className="es-btn-soft w-full">المتابعة دون الملفات</button>}</div>}
    </Card>
  );
  const banners = <>
    {offlineQueued > 0 && <div className={`rounded-2xl p-3 ${TONE.warn}`}><div className="flex items-center justify-between gap-2"><span className="flex items-center gap-1.5 text-sm font-medium"><Icon name="warn" size={16} className="shrink-0" />{offlineQueued} زيارة محفوظة على الجهاز لم تُرسل بعد</span><button type="button" onClick={() => void flushQueue()} className="shrink-0 rounded-xl bg-[var(--surface)] px-3 py-1.5 text-xs font-medium text-[var(--ink)]">مزامنة الآن</button></div>
      {queueNote && <div role="alert" className="mt-2 text-xs font-medium text-[var(--danger)]">{queueNote}{queueNote === SESSION_EXPIRED && <> — <a href="/login" target="_blank" rel="noopener" className="underline">تسجيل الدخول</a></>}</div>}</div>}
    {failedVisits.length > 0 && <div role="alert" className={`rounded-2xl p-3 ${TONE.bad}`}>
      <div className="flex items-center gap-1.5 text-sm font-medium"><Icon name="warn" size={16} />{failedVisits.length} زيارة لم تُحفظ على الخادم</div>
      <ul className="mt-2 space-y-2">{failedVisits.map((f, i) => <li key={`${f.at}-${i}`} className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-[var(--surface)] p-2 text-xs">
        <div className="min-w-0"><div className="font-medium text-[var(--ink)]" dir="auto">{f.doctor || doctors.find(d => d.id === f.payload.doctorId)?.name || "طبيب"} · {new Date(f.at).toLocaleString("ar-SA-u-nu-latn-ca-gregory", { timeZone: "Asia/Riyadh", dateStyle: "medium", timeStyle: "short" })}</div>
          <div className="mt-0.5 text-[var(--danger)]">{f.reason}</div></div>
        <div className="flex gap-1.5"><button type="button" onClick={() => retryFailed(i)} className="rounded-lg bg-[var(--surface-2)] px-2.5 py-1 font-medium text-[var(--ink)]">إعادة المحاولة</button>
          <button type="button" onClick={() => { if (confirm("حذف هذه الزيارة من الجهاز نهائيًا؟")) dropFailed(i); }} className="rounded-lg px-2.5 py-1 font-medium text-[var(--danger)]">حذف</button></div></li>)}</ul></div>}
    {locked && <div role="status" className={`flex items-center gap-1.5 rounded-2xl p-3 text-sm font-medium ${TONE.ok}`}><Icon name="check" size={16} />حُفظت الزيارة — يتبقى رفع الملفات فقط</div>}
  </>;

  const header = (
    <div className="mb-3">
      {role === "sales_rep" && <EntryTabs active="visit" />}
      <div className="flex items-end justify-between gap-3"><div>
        {todayPlan.length > 0 && <p className="text-xs font-medium text-[var(--accent-text)]">زيارات اليوم · {planDone} من {todayPlan.length}</p>}
        <h1 className="text-xl font-semibold text-[var(--ink)]">تسجيل زيارة</h1>
        </div></div>
    </div>
  );

  // ───────────── layouts ─────────────
  if (phone) {
    const adv = (n: number) => window.setTimeout(() => setWiz(n), 320);
    const oc = OUTCOMES.find(o => o.id === outcome);
    const sampleStepOn = status === "completed" && (presented.length > 0 || outcome === "order");
    const afterOutcome = (o: Outcome) => { if (o.id === "competitor") openCompetitors(); setOutcome(o.id); setStatus(o.status); if (o.status !== "completed") setSampleRows([]); if (o.id !== "order") setOrderRows({}); adv(o.status === "completed" && (presented.length || o.id === "order") ? 3 : 4); };
    const react = (pid: string, r: Reaction) => { const cur = presented.find(x => x.productId === pid); if (cur && cur.reaction === r) togglePresented(pid); else if (cur) setReaction(pid, r); else setPresented(p => [...p, { productId: pid, reaction: r }]); };
    const pname = (id: string) => products.find(p => p.id === id)?.name || "";
    const fuText = fuLabel || (followUpAt ? followUpAt.slice(5).split("-").reverse().join("/") : "");
    const chips: Array<[string, number]> = [];
    if (selectedDoctor) chips.push([selectedDoctor.name, 0]);
    if (wiz > 1) chips.push([presented.length ? presented.map(x => `${pname(x.productId)} (${REACTION_LABELS[x.reaction]})`).join("، ") : "دون منتجات", 1]);
    if (oc && wiz > 2) chips.push([oc.label, 2]);
    if (wiz > 3 && sampleStepOn) chips.push([sampleTotal ? `${sampleTotal} عينة` : "دون عينات", 3]);
    if (wiz > 4) chips.push([followUpAt ? `متابعة ${fuText}` : "دون متابعة", 4]);
    const back = () => setWiz(Math.max(0, wiz === 4 && !sampleStepOn ? 2 : wiz - 1));
    const appendNote = (t: string) => { const b = effNotes.trim(); setNotesTouched(true); setNotes((b ? `${b}${/[.!؟?،,]$/.test(b) ? "" : "."} ` : "") + t); };
    const showSamples = samplesYes || sampleTotal > 0;
    const q = (e: string, t: string) => <div className="mb-4"><p className="text-xs font-medium text-[var(--accent-text)]">{e}</p><h2 className="mt-1 text-[24px] font-semibold leading-tight text-[var(--ink)]">{t}</h2></div>;
    const review: Array<[string, string, number]> = [["الطبيب", selectedDoctor?.name || "—", 0], ["المنتجات", presented.length ? presented.map(x => `${pname(x.productId)} (${REACTION_LABELS[x.reaction]})`).join("، ") : "لا يوجد", 1], ["النتيجة", oc ? oc.label : status === "completed" ? "تمت" : "—", 2],
      ...(sampleStepOn ? [["العينات", sampleTotal ? sampleState.items.map(i => `${pname(i.productId)} ×${i.quantity}`).join("، ") : "لا يوجد", 3] as [string, string, number]] : []), ["المتابعة", followUpAt ? fuText : "لا يوجد", 4]];
    return (
      <form id="nv-form" onSubmit={submit} className={`mt-1 pb-28 ${wide ? "grid grid-cols-[minmax(0,1fr)_260px] items-start gap-4" : "mx-auto max-w-2xl"}`}>
        <div className="min-w-0 space-y-3">
        {header}
        <div>
          <div className="flex items-center gap-2">
            <button type="button" aria-label="رجوع" disabled={wiz === 0 || locked} onClick={back} className="es-iconbtn !bg-[var(--surface)] disabled:opacity-30"><span aria-hidden className="text-lg leading-none"><Icon name="chevron-right" size={16} /></span></button>
            <div className="es-track flex-1"><i className="transition-all duration-500" style={{ width: `${(wiz + 1) / 6 * 100}%` }} /></div>
            <span className="shrink-0 text-xs font-medium tabular-nums text-[var(--muted)]">{wiz + 1}/6</span>
          </div>
          {chips.length > 0 && <div className="mt-2 flex gap-1.5 overflow-x-auto pb-1">{chips.map(([t, s], i) => <button key={i} type="button" onClick={() => !locked && setWiz(s)} className={`max-w-[70%] shrink-0 truncate rounded-full px-3 py-1.5 text-[11.5px] font-medium transition ${s === wiz ? "bg-[var(--accent)] text-[var(--accent-ink)]" : "bg-[var(--surface)] text-[var(--ink-soft)] hover:bg-[var(--surface-3)]"}`} dir="auto">{t}</button>)}</div>}
        </div>
        {banners}
        <div key={wiz} className="nv-step">
        <fieldset disabled={locked} className="m-0 min-w-0 space-y-3 border-0 p-0">
          {wiz === 0 && <>{doctorSection}{selectedDoctor && <button type="button" onClick={() => setWiz(1)} className="es-btn-accent min-h-14 w-full !text-base">المتابعة مع {selectedDoctor.name.split(" ").slice(0, 2).join(" ")}</button>}</>}

          {wiz === 1 && <section className="space-y-3 pb-36">
            {q("الخطوة 2", "ما الذي عرضته على الطبيب؟")}
            {ctx?.brief && <Brief text={ctx.brief} />}
            {ctx && <QuickBrief ctx={ctx} doctorId={doctorId} onChanged={() => setCtxN(n => n + 1)} onSame={samePresented} already={presented.map(x => x.productId)} />}
            {contextCard && <details className="rounded-[22px] bg-[var(--surface)] px-4 py-3"><summary className="cursor-pointer text-sm font-medium text-[var(--ink)]">كل تفاصيل الطبيب</summary><div className="mt-3">{contextCard}</div></details>}
            <button type="button" onClick={() => void presentFrom()} className="nv-tap es-btn-accent min-h-14 w-full !text-base"><Icon name="library" size={18} />اعرض البروشور على الطبيب</button>
            {productsView.map((p, i) => { const sel = presented.find(x => x.productId === p.id); const b = p.cat?.brochures?.[0];
              return <div key={p.id} className={`nv-pop rounded-[22px] p-3 transition-all ${sel ? "bg-[var(--accent-soft)] ring-2 ring-[var(--accent-strong)]" : "bg-[var(--surface)]"}`} style={{ animationDelay: `${i * 40}ms` }}>
                <div className="flex items-center gap-3">
                  <div className="relative h-12 w-12 shrink-0 overflow-hidden rounded-xl" style={{ background: p.cat?.color || "var(--accent-soft)" }}>
                    {b ? <BrochureCover url={brochureUrl(b.id)} mime={b.mime} className="h-full w-full bg-[var(--surface)]" /> : !p.cat?.image_available ? <div className={`grid h-full w-full place-items-center text-sm font-semibold ${p.cat?.color ? "text-white" : "text-[var(--ink)]"}`}>{p.name.slice(0, 2).toUpperCase()}</div> : <ProductThumb id={p.id} name={p.name} />}
                    {sel && <span className="absolute inset-0 grid place-items-center bg-[color-mix(in_oklab,var(--accent)_70%,transparent)] text-[var(--accent-ink)]"><Icon name="check" size={20} /></span>}
                  </div>
                  <div className="min-w-0 flex-1"><div className="flex items-center gap-1.5"><b className="truncate text-base font-medium text-[var(--ink)]" dir="auto">{p.name}</b>{p.suggested && <Pill tone="warn">مقترح</Pill>}</div>
                    <div className="truncate text-[11px] text-[var(--muted)]">{p.cat?.tagline || PRODUCT_DESC[p.name] || ""}</div></div>
                  {p.cat && <button type="button" onClick={() => void presentFrom(p.id)} className="flex shrink-0 items-center gap-1 rounded-xl bg-[var(--surface-2)] px-3 py-2 text-xs font-medium text-[var(--ink)] hover:bg-[var(--surface-3)]"><Icon name="library" size={14} />عرض</button>}
                </div>
                <div className="mt-3 grid grid-cols-3 gap-2">{(Object.keys(REACTION_LABELS) as Reaction[]).map(v => { const on = sel?.reaction === v;
                  return <button key={v} type="button" onClick={() => react(p.id, v)} aria-pressed={on} className={`nv-tap min-h-12 rounded-2xl text-[13px] font-medium transition ${on ? RX_ON[v] : "bg-[var(--surface-2)] text-[var(--ink-soft)]"}`}>{REACTION_LABELS[v]}</button>; })}</div>
              </div>; })}
            <button type="button" onClick={() => { setPresented([]); setSampleRows([]); setWiz(2); }} className="w-full py-2 text-center text-sm font-medium text-[var(--muted)] hover:text-[var(--ink)]">لم أعرض منتجات</button>
            {presented.length > 0 && createPortal(<div className="nv-sheet fixed inset-x-0 bottom-[4.75rem] z-40 px-3" dir="rtl"><div className="mx-auto max-w-lg rounded-[24px] bg-[var(--surface)] p-3 text-[var(--ink)] shadow-lg">
              <p className="mb-2 text-center text-sm font-medium">سُجّل {presented.length} منتج — منتج آخر؟</p>
              <div className="grid grid-cols-2 gap-2"><button type="button" onClick={() => window.scrollTo({ top: 0, behavior: "smooth" })} className="nv-tap es-btn-soft min-h-12">منتج آخر</button>
                <button type="button" onClick={() => setWiz(2)} className="nv-tap es-btn-accent min-h-12">التالي</button></div></div></div>, document.body)}
            {presenting && catalog && <DetailingPresenter products={catalog} startId={presenting} doctor={selectedDoctor ? { id: selectedDoctor.id, name: selectedDoctor.name } : null} initialReactions={Object.fromEntries(presented.map(x => [x.productId, x.reaction]))} onClose={presenterClosed} />}
          </section>}

          {wiz === 2 && <section>
            {q("الخطوة 3", "نتيجة الزيارة؟")}
            <div className="grid grid-cols-2 gap-2.5">{OUTCOMES.map((o, i) => <button key={o.id} type="button" onClick={() => afterOutcome(o)} aria-pressed={outcome === o.id}
              className={`nv-tap nv-pop flex min-h-[76px] flex-col items-center justify-center gap-1.5 rounded-[20px] px-2 text-[13.5px] font-medium transition ${OUTCOMES.length % 2 && i === OUTCOMES.length - 1 ? "col-span-2" : ""} ${outcome === o.id ? "bg-[var(--accent)] text-[var(--accent-ink)]" : o.tone}`} style={{ animationDelay: `${i * 30}ms` }}><Icon name={o.icon} size={20} />{o.label}</button>)}</div>
          </section>}

          {wiz === 3 && <section>
            {q("الخطوة 4", outcome === "order" ? "الطلب والعينات" : "هل قدّمت عينات؟")}
            {outcome === "order" && doctorId && <ClinicHint doctorId={doctorId} order />}{outcome === "order" && <div className="es-card mt-3 !p-3"><OrderBox products={products} first={presented.map(x => x.productId)} rows={orderRows} set={setOrderRows} /></div>}
            {!presented.length ? <button type="button" onClick={() => setWiz(4)} className="nv-tap es-btn-accent mt-3 min-h-14 w-full !text-base">التالي</button>
            : !showSamples ? <div className="grid grid-cols-2 gap-3">
              <button type="button" onClick={() => { setSampleRows([]); adv(4); }} className="nv-tap min-h-32 rounded-[24px] bg-[var(--surface)] text-2xl font-medium text-[var(--ink)]">لا</button>
              <button type="button" onClick={() => setSamplesYes(true)} className="nv-tap min-h-32 rounded-[24px] bg-[var(--accent-soft)] text-2xl font-medium text-[var(--accent-text)]">نعم</button></div>
            : <div className="space-y-3">{presented.map(x => { const row = sampleRows.find(r => r.productId === x.productId); const qty = row?.quantity || 0;
                return <div key={x.productId} className={`rounded-[22px] p-3 transition ${qty ? "bg-[var(--accent-soft)] ring-2 ring-[var(--accent-strong)]" : "bg-[var(--surface)]"}`}>
                  <div className="flex items-center justify-between gap-2"><b className="truncate font-medium text-[var(--ink)]" dir="auto">{pname(x.productId)}</b>
                    <span className="flex items-center gap-2"><button type="button" aria-label="تقليل" onClick={() => updateSample(x.productId, { quantity: Math.max(0, qty - 1) })} disabled={!qty} className="grid h-11 w-11 place-items-center rounded-xl bg-[var(--surface-2)] text-lg text-[var(--ink)] disabled:opacity-30">−</button>
                      <b className="w-7 text-center text-lg font-medium tabular-nums text-[var(--ink)]">{qty}</b>
                      <button type="button" aria-label="زيادة" onClick={() => updateSample(x.productId, { quantity: Math.min(10000, qty + 1) })} className="grid h-11 w-11 place-items-center rounded-xl bg-[var(--accent)] text-lg text-[var(--accent-ink)]">+</button></span></div>
                  {qty > 0 && <div className="mt-2.5 flex flex-wrap gap-1.5">{(Object.keys(PURPOSE_LABELS) as SamplePurpose[]).map(v => <button key={v} type="button" onClick={() => updateSample(x.productId, { purpose: v })} aria-pressed={row?.purpose === v}
                    className={`min-h-10 rounded-full px-3 text-xs font-medium transition ${row?.purpose === v ? "bg-[var(--accent)] text-[var(--accent-ink)]" : row?.purpose ? "bg-[var(--surface-2)] text-[var(--muted)]" : TONE.warn}`}>{PURPOSE_LABELS[v]}</button>)}</div>}
                </div>; })}
              {sampleInvalid && <div className={`rounded-xl p-2 text-xs font-medium ${TONE.warn}`}>{sampleState.error}</div>}
              <button type="button" disabled={sampleInvalid} onClick={() => setWiz(4)} className="nv-tap es-btn-accent min-h-14 w-full !text-base disabled:opacity-40">تأكيد</button></div>}
          </section>}

          {wiz === 4 && <section>
            {q("الخطوة 5", "موعد المتابعة؟")}
            <div className="grid grid-cols-2 gap-2.5">{FU.map(([l, dd], i) => { const v = fuDate(dd); return <button key={l} type="button" onClick={() => { setFollowUpAt(v); setFuLabel(l); setFuCustom(false); adv(5); }} aria-pressed={followUpAt === v}
              className={`nv-tap nv-pop min-h-[70px] rounded-[20px] text-base font-medium transition ${followUpAt === v ? "bg-[var(--accent)] text-[var(--accent-ink)]" : "bg-[var(--surface)] text-[var(--ink)] hover:bg-[var(--surface-3)]"}`} style={{ animationDelay: `${i * 30}ms` }}>{l}</button>; })}
              <button type="button" onClick={() => setFuCustom(true)} className={`nv-tap flex min-h-[70px] items-center justify-center gap-2 rounded-[20px] text-base font-medium ${fuCustom ? "bg-[var(--accent-soft)] text-[var(--accent-text)] ring-2 ring-[var(--accent-strong)]" : "bg-[var(--surface)] text-[var(--ink)] hover:bg-[var(--surface-3)]"}`}><Icon name="calendar" size={18} />تاريخ آخر</button>
              <button type="button" onClick={() => { setFollowUpAt(""); setFuLabel(""); setFollowUpNote(""); setFuCustom(false); adv(5); }} className="nv-tap min-h-[70px] rounded-[20px] bg-[var(--surface)] text-base font-medium text-[var(--muted)] hover:bg-[var(--surface-3)]">دون متابعة</button></div>
            {fuCustom && <div className="nv-pop mt-3 space-y-2 rounded-[22px] bg-[var(--surface)] p-3">
              <input type="date" min={riyadhDay} value={followUpAt} onChange={e => { setFollowUpAt(e.target.value); setFuLabel(""); }} aria-label="تاريخ المتابعة" className={`${FIELD} !min-h-12 !text-base`} />
              <input value={followUpNote} onChange={e => setFollowUpNote(e.target.value)} placeholder="المطلوب في المتابعة (اختياري)" aria-label="المطلوب في المتابعة" className={`${FIELD} !min-h-12`} />
              <button type="button" disabled={!followUpAt} onClick={() => setWiz(5)} className="es-btn-accent min-h-12 w-full disabled:opacity-40">تأكيد</button></div>}
          </section>}
        </fieldset>

          {wiz === 5 && <section className="space-y-3 pb-24">
            {q("آخر خطوة", "ملخص الزيارة")}
            <div className="overflow-hidden rounded-[24px] bg-[var(--surface)]">{review.map(([l, v, s]) => <div key={l} className="flex min-h-14 items-center gap-3 border-b border-[var(--border)] px-4 last:border-0">
              <span className="w-16 shrink-0 text-xs text-[var(--muted)]">{l}</span><span className="min-w-0 flex-1 text-sm font-medium text-[var(--ink)]" dir="auto">{v}</span>
              {!locked && <button type="button" aria-label={`تعديل ${l}`} onClick={() => setWiz(s)} className="es-iconbtn es-iconbtn-sm"><Icon name="pen" size={15} /></button>}</div>)}</div>
            {!locked && competitorSection}
            <div className="es-card !p-4">
              <div className="mb-2 flex items-center justify-between gap-2"><b className="es-card-title">ملاحظات الزيارة</b>{!notesTouched && effNotes && <span className="flex items-center gap-1 text-[11.5px] text-[var(--accent-text)]"><Icon name="sparkle" size={13} />كُتبت تلقائيًا من إجاباتك</span>}</div>
              <div className="relative"><textarea value={effNotes} disabled={locked} onChange={e => { setNotesTouched(true); setNotes(e.target.value); }} rows={4} placeholder="اكتب أو اضغط الميكروفون وتحدّث…"
                aria-label="ملاحظات الزيارة" className={`${AREA} min-h-28 resize-none !pl-16 !text-[15px] !leading-7`} dir="auto" />
                {!locked && <div className="absolute bottom-3 left-3"><VoiceNote compact onText={t => appendNote(t)} /></div>}</div>
              {!locked && <div className="mt-2 flex flex-wrap gap-1.5">{quick.slice(0, 4).map(t => <button key={t} type="button" onClick={() => appendNote(t)} className="min-h-9 rounded-full bg-[var(--surface-2)] px-3 text-xs font-medium text-[var(--ink-soft)] transition hover:bg-[var(--surface-3)] active:scale-95">+ {t}</button>)}</div>}
              {!notesOk && <p className="mt-2 text-xs font-medium text-[var(--danger)]">يجب ألا تقل الملاحظات عن 10 أحرف</p>}
            </div>
            {extrasSection}
            {errBox}
            {locked && <button type="button" onClick={() => setDone(true)} className="es-btn-soft w-full !bg-[var(--surface)]">المتابعة دون الملفات</button>}
            {createPortal(<div className="fixed inset-x-0 bottom-[4.75rem] z-40 px-3" dir="rtl"><div className="mx-auto max-w-lg">
              <button type="submit" form="nv-form" disabled={!canSave} className="es-btn-accent min-h-14 w-full !text-lg disabled:opacity-50">{saveLabel}</button></div></div>, document.body)}
          </section>}
        </div>
        </div>
        {wide && <aside className="sticky top-4 space-y-2 rounded-[22px] bg-[var(--surface)] p-3">
          <b className="es-card-title block px-1">ملخص الزيارة</b>
          {review.map(([l, v, st]) => <button key={l} type="button" disabled={locked} onClick={() => setWiz(st)} className={`block w-full rounded-xl px-3 py-2 text-right transition ${wiz === st ? "bg-[var(--accent-soft)]" : "hover:bg-[var(--surface-2)]"}`}>
            <span className="block text-[11px] text-[var(--muted)]">{l}</span><span className="block text-[13px] font-medium leading-5 text-[var(--ink)]" dir="auto">{v}</span></button>)}
        </aside>}
        <style>{NV_CSS}</style>
      </form>
    );
  }

  return (
    <form onSubmit={submit} className="mt-1">
      {header}
      <div className={mode === "desktop" ? "grid grid-cols-[1fr_360px] items-start gap-4" : "space-y-3 pb-28"}>
        <div className="min-w-0 space-y-3">
          {banners}
          <fieldset disabled={locked} className="m-0 min-w-0 space-y-3 border-0 p-0">
            {doctorSection}
            {mode === "tablet" && contextCard}
            {productsSection}
            {resultSection}
          </fieldset>
          {extrasSection}
        </div>
        {mode === "desktop" ? <div className="sticky top-4 space-y-3">{summary(true)}{contextCard}</div>
          : <div className="fixed bottom-0 left-0 right-0 z-30 bg-gradient-to-t from-[var(--page)] via-[color-mix(in_oklab,var(--page)_95%,transparent)] to-transparent p-3 lg:right-[272px]">
            <div className="mx-auto flex max-w-3xl items-center gap-3 rounded-2xl bg-[var(--surface)] p-2.5">
              <div className="flex gap-1">{checks.filter(c => !c.optional).map(c => <span key={c.label} title={c.label} className={`h-2.5 w-2.5 rounded-full ${c.ok ? "bg-[var(--accent-strong)]" : "bg-[var(--warn)]"}`} />)}</div>
              <div className="flex-1 truncate text-xs text-[var(--muted)]">{!doctorId ? "اختر الطبيب" : !notesOk ? "اكتب ملاحظات الزيارة" : sampleInvalid ? sampleState.error : "جاهزة للحفظ"}</div>
              {err && <div className="max-w-[40%] truncate text-xs text-[var(--danger)]" title={err}>{err}</div>}
              <button type="submit" disabled={!canSave} className="es-btn-accent !px-6 disabled:opacity-40">{loading ? "جارٍ الحفظ…" : locked ? "إعادة الرفع" : "حفظ الزيارة"}</button>
            </div>
          </div>}
      </div>
    </form>
  );
}

type Outcome = { id: string; label: string; icon: string; status: "completed" | "postponed" | "cancelled"; note: string; tone: string };
const POS = "bg-[var(--surface)] text-[var(--accent-text)] hover:bg-[var(--surface-3)]", NEU = "bg-[var(--surface)] text-[var(--ink)] hover:bg-[var(--surface-3)]", NEG = "bg-[var(--surface)] text-[var(--danger)] hover:bg-[var(--surface-3)]", LATER = "bg-[var(--surface)] text-[var(--ink-soft)] hover:bg-[var(--surface-3)]";
/** One tap = the visit's result: sets the status and a sentence for the auto-written notes. */
const OUTCOMES: Outcome[] = [
  { id: "interested", label: "مهتم", icon: "star", status: "completed", note: "الطبيب مهتم وطلب تفاصيل أكثر", tone: POS },
  { id: "quote", label: "طلب عرض سعر", icon: "receipt", status: "completed", note: "طلب عرض سعر", tone: POS },
  { id: "samples", label: "طلب عينات", icon: "samples", status: "completed", note: "طلب عينات إضافية", tone: POS },
  { id: "order", label: "طلب / سيطلب", icon: "sales", status: "completed", note: "طلب", tone: POS },
  { id: "trial", label: "سيجرب مع المرضى", icon: "products", status: "completed", note: "سيجرب المنتج مع المرضى", tone: NEU },
  { id: "followup", label: "يحتاج متابعة", icon: "repeat", status: "completed", note: "يحتاج متابعة قريبة", tone: NEU },
  { id: "price", label: "متحفظ على السعر", icon: "wallet", status: "completed", note: "لديه تحفظ على السعر", tone: NEG },
  { id: "competitor", label: "يتعامل مع منافس", icon: "flag", status: "completed", note: "يتعامل مع منتج منافس", tone: NEG },
  { id: "no", label: "غير مهتم", icon: "x", status: "completed", note: "الطبيب غير مهتم حاليًا", tone: NEG },
  { id: "later", label: "تأجلت", icon: "time", status: "postponed", note: "تأجلت الزيارة", tone: LATER },
  { id: "absent", label: "الطبيب غير موجود", icon: "account", status: "cancelled", note: "الطبيب غير موجود", tone: LATER },
];
const FU: Array<[string, number]> = [["غداً", 1], ["بعد أسبوع", 7], ["بعد أسبوعين", 14], ["بعد شهر", 30]];
const RX_ON: Record<Reaction, string> = { interested: "bg-[var(--accent)] text-[var(--accent-ink)]", neutral: "bg-[var(--surface-3)] text-[var(--ink)]", not_interested: "bg-[var(--danger)] text-[var(--surface)]" };
const NV_CSS = `
@keyframes nv-step{from{opacity:0;transform:translateX(-16px)}to{opacity:1;transform:none}}
@keyframes nv-pop{from{opacity:0;transform:translateY(8px) scale(.98)}to{opacity:1;transform:none}}
@keyframes nv-sheet{from{transform:translateY(130%)}to{transform:none}}
.nv-step{animation:nv-step .35s cubic-bezier(.2,.8,.2,1) both}.nv-pop{animation:nv-pop .4s cubic-bezier(.2,.8,.2,1) both}.nv-sheet{animation:nv-sheet .35s cubic-bezier(.2,.8,.2,1) both}
.nv-tap{transition:transform .12s}.nv-tap:active{transform:scale(.95)}
@media (prefers-reduced-motion:reduce){.nv-step,.nv-pop,.nv-sheet{animation:none}}`;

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
function Title({ eyebrow, title, icon, sub }: { eyebrow?: string; title: string; icon: string; sub?: string }) {
  return <div className="mb-3 flex items-center gap-3">
    <span className="grid h-10 w-10 shrink-0 place-items-center rounded-[13px] bg-[var(--surface-2)] text-[var(--ink-soft)]"><Icon name={icon} size={18} /></span>
    <div className="min-w-0">{eyebrow && <div className="text-[11.5px] font-medium text-[var(--accent-text)]">{eyebrow}</div>}<h2 className="es-card-title">{title}</h2>{sub && <div className="text-[11px] text-[var(--muted)]">{sub}</div>}</div>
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
  const gap = ctx.doctor.visits_per_month ? Math.ceil(30 / ctx.doctor.visits_per_month) : null;
  const late = gap !== null && ctx.daysSince !== null && ctx.daysSince > gap;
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

function SuccessScreen({ doctor, doctorId, next: planNext, onNew }: { doctor: string; doctorId: string; next: TodayItem | null; onNew: () => void }) {
  const [near, setNear] = useState<{ doctor_id: string; doctor_name: string; clinic_name: string; reason: string } | null>(null);
  useEffect(() => { if (planNext) return; fetch(`/api/my/next-doctor?after=${doctorId}`).then(r => r.ok ? r.json() : null).then(j => j?.next && setNear(j.next)).catch(() => {}); }, [planNext, doctorId]);
  const next = planNext || (near ? { id: "", doctor_id: near.doctor_id, doctor_name: near.doctor_name, clinic_name: near.clinic_name, product_id: null, product_name: near.reason, done: false } : null);
  return (
    <div className="mx-auto mt-6 max-w-md space-y-5 text-center">
      <div className="mx-auto grid h-24 w-24 animate-[pop_.45s_ease-out] place-items-center rounded-full bg-[var(--accent-soft)] text-[var(--accent-text)]"><Icon name="check" size={44} /></div>
      <div><div className="text-2xl font-semibold text-[var(--ink)]">سُجّلت الزيارة</div><div className="mt-1 text-sm text-[var(--muted)]" dir="auto">{doctor}</div></div>
      {next ? <div className="es-card text-right">
        <p className="text-xs font-medium text-[var(--accent-text)]">{planNext ? "الزيارة التالية في خطتك" : "الأكثر حاجة إلى زيارة"}</p>
        <p className="mt-1 font-medium text-[var(--ink)]" dir="auto">{next.doctor_name}</p>
        <p className="text-sm text-[var(--muted)]" dir="auto">{[next.clinic_name, next.product_name].filter(Boolean).join(" · ")}</p>
        <a href={`/visits/new?doctorId=${next.doctor_id}${next.product_id ? `&productId=${next.product_id}` : ""}`} className="es-btn-accent mt-3 min-h-12 w-full">ابدأ الزيارة</a>
      </div> : <Link href="/plans" className="es-btn-accent w-full"><Icon name="plans" size={17} />خطتي</Link>}
      <div className="grid grid-cols-3 gap-2">
        <button type="button" onClick={onNew} className="es-btn-soft min-h-12 !bg-[var(--surface)] hover:!bg-[var(--surface-3)]">زيارة جديدة</button>
        <Link href="/visits" className="grid min-h-12 place-items-center rounded-2xl bg-[var(--surface)] text-sm font-semibold text-[var(--ink)]">زياراتي</Link>
        {doctorId ? <Link href={`/doctors/${doctorId}`} className="grid min-h-12 place-items-center rounded-2xl bg-[var(--surface)] text-sm font-semibold text-[var(--ink)]">صفحة الطبيب</Link>
          : <Link href="/" className="grid min-h-12 place-items-center rounded-2xl bg-[var(--surface)] text-sm font-semibold text-[var(--ink)]">الرئيسية</Link>}
      </div>
      <style>{`@keyframes pop{0%{transform:scale(.4);opacity:0}70%{transform:scale(1.1)}100%{transform:scale(1);opacity:1}}`}</style>
    </div>
  );
}

/** What to know before going in: what happened last time, what was promised, and the clinic's ordering rhythm. */
function QuickBrief({ ctx, doctorId, onChanged, onSame, already }: { ctx: VisitContext; doctorId: string; onChanged: () => void; onSame: (ids: string[]) => void; already: string[] }) {
  const last = ctx.history[0];
  if (!last && !ctx.followups.length) return <ClinicHint doctorId={doctorId} />;
  return <section className="es-card space-y-2 !p-3.5">
    {last && <div className="text-[13px] leading-6" dir="auto"><b className="text-[var(--ink)]">آخر مرة{ctx.daysSince !== null ? ` (منذ ${ctx.daysSince} يوم)` : ""}: </b>
      {last.presented.map(p => `${p.name} (${REACTION_LABELS[p.reaction as Reaction] || p.reaction})`).join("، ")}{last.presented.length && last.notes ? " — " : ""}<span className="text-[var(--ink-soft)]">{last.notes ? last.notes.slice(0, 140) : ""}</span></div>}
    {last && last.presented.some(p => !already.includes(p.product_id)) && <button type="button" onClick={() => onSame(last.presented.map(p => p.product_id))} className="es-btn-soft w-full"><Icon name="repeat" size={16} />منتجات المرة السابقة نفسها</button>}
    {ctx.followups.slice(0, 2).map(f => <FollowupRow key={f.source + f.id} f={f} today={riyadhToday()} onChanged={onChanged} />)}
    <ClinicHint doctorId={doctorId} />
  </section>;
}

/** Quantities the doctor ordered (or promised), shown products first. */
function OrderBox({ products, first, rows, set }: { products: Array<{ id: string; name: string }>; first: string[]; rows: Record<string, number>; set: (f: (r: Record<string, number>) => Record<string, number>) => void }) {
  const [more, setMore] = useState(false);
  const list = [...products].sort((a, b) => Number(first.includes(b.id) || (rows[b.id] || 0) > 0) - Number(first.includes(a.id) || (rows[a.id] || 0) > 0));
  const shown = more ? list : list.filter(p => first.includes(p.id) || (rows[p.id] || 0) > 0);
  const step = (id: string, d: number) => set(r => ({ ...r, [id]: Math.max(0, Math.min(10000, (r[id] || 0) + d)) }));
  return <div className="space-y-2">
    {(shown.length ? shown : list.slice(0, 4)).map(p => { const n = rows[p.id] || 0; return <div key={p.id} className={`flex items-center gap-2 rounded-2xl p-2.5 ${n ? "ring-2 ring-[var(--accent-strong)] bg-[var(--accent-soft)]" : "bg-[var(--surface-2)]"}`}>
      <b className="min-w-0 flex-1 truncate text-sm font-medium text-[var(--ink)]" dir="auto">{p.name}</b>
      <button type="button" aria-label="تقليل" disabled={!n} onClick={() => step(p.id, -1)} className="grid h-10 w-10 place-items-center rounded-xl bg-[var(--surface)] text-lg text-[var(--ink)] disabled:opacity-30">−</button>
      <input type="number" inputMode="numeric" min={0} value={n || ""} placeholder="0" onChange={e => set(r => ({ ...r, [p.id]: Math.max(0, Math.min(10000, Math.floor(Number(e.target.value) || 0))) }))} aria-label={`كمية ${p.name}`} className="h-10 w-16 rounded-xl text-center text-base font-medium text-[var(--ink)] outline-none focus:ring-2 focus:ring-[var(--accent-strong)]" />
      <button type="button" aria-label="زيادة" onClick={() => step(p.id, 1)} className="grid h-10 w-10 place-items-center rounded-xl bg-[var(--surface)] text-lg text-[var(--ink)]">+</button>
    </div>; })}
    {!more && list.length > shown.length && <button type="button" onClick={() => setMore(true)} className="w-full py-1.5 text-xs font-medium text-[var(--accent-text)]">كل المنتجات</button>}
  </div>;
}
