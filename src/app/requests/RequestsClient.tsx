"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Icon } from "@/components/Icon";
import { AREA, Empty, FIELD, INK, LABEL, Note, Pill, TONE, type Tone } from "@/components/office/kit";
import { allowedRequestTransitions, isOpenRequest, REQUEST_CATEGORIES as categories, REQUEST_PRIORITY_LABEL as priorities, requestSlaState, requestStatusLabel, type RequestStatus } from "@/lib/request-workflow";
import { requestDueToRiyadhInput, riyadhInputToIso } from "@/lib/request-dates";

type RequestRow = {
  id: string;
  kind: string;
  title: string;
  body: string;
  status: RequestStatus;
  priority: string;
  category: string;
  due_at: string | null;
  created_at: string;
  updated_at: string;
  requester_name?: string;
  assigned_to: string | null;
  assigned_name: string | null;
  response: string;
  resolution_summary: string;
  urgent_reason: string;
  reference_type: string | null;
  reference_id: string | null;
  file_name: string | null;
  signed_file_name: string | null;
  event_count: number;
};

type EventRow = {
  id: string;
  event_type: string;
  visibility: "shared" | "admin";
  message: string;
  from_status: string | null;
  to_status: string | null;
  actor_name: string;
  actor_role: string | null;
  created_at: string;
};

type Assignee = { id: string; name: string };
type ViewMode = "list" | "board";

const priorityTone: Record<string, Tone> = { low: "mute", normal: "ok", high: "warn", urgent: "bad" };
const statusTone = (status: string): Tone => {
  if (["completed", "closed", "approved", "in_progress", "reopened"].includes(status)) return "ok";
  if (["rejected", "cancelled"].includes(status)) return "bad";
  if (["pending", "needs_info", "deferred"].includes(status)) return "warn";
  return "mute";
};
/** Field caption; a required one carries a red mark. */
const Lbl = ({ children, req }: { children: React.ReactNode; req?: boolean }) => <span className={LABEL}>{children}{req && <span className="text-[var(--danger)]"> *</span>}</span>;
const box = "es-card !p-4";
const cardTitle = "text-[15px] font-semibold text-[var(--ink)]";
const boardColumns = [
  { key: "incoming", label: "الوارد", statuses: ["pending", "reopened"] },
  { key: "working", label: "قيد العمل", statuses: ["in_progress", "needs_info"] },
  { key: "approved", label: "القرار والتنفيذ", statuses: ["approved", "deferred"] },
  { key: "done", label: "مغلقة", statuses: ["completed", "closed", "rejected", "cancelled"] },
];

function RequestCard({ row, isAdmin, onOpen }: { row: RequestRow; isAdmin: boolean; onOpen: () => void }) {
  const sla = requestSlaState(row);
  return <button type="button" onClick={onOpen} className="es-card w-full !p-4 text-right transition hover:-translate-y-0.5 hover:bg-[var(--surface-2)]">
    <div className="flex items-start justify-between gap-3">
      <div className="min-w-0">
        <div className="flex flex-wrap items-center gap-2">
          <span className="font-mono text-[11px] font-medium text-[var(--muted)]">#{row.id.slice(0, 8).toUpperCase()}</span>
          <Pill tone={priorityTone[row.priority] ?? "ok"}>{priorities[row.priority] || row.priority}</Pill>
        </div>
        <div className="mt-2 line-clamp-2 text-[15px] font-semibold text-[var(--ink)]">{row.title}</div>
        <div className="mt-1 text-xs text-[var(--muted)]">{isAdmin && row.requester_name ? `${row.requester_name} · ` : ""}{categories[row.category] || row.category}</div>
      </div>
      <Pill tone={statusTone(row.status)}>{requestStatusLabel[row.status] || row.status}</Pill>
    </div>
    <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-[var(--border)] pt-3 text-[11px] text-[var(--muted)]">
      <span>{row.assigned_name ? `المسؤول: ${row.assigned_name}` : "غير معيّن"}</span>
      <span className={sla === "overdue" ? `font-medium ${INK.bad}` : sla === "due_soon" ? `font-medium ${INK.warn}` : ""}>{sla === "overdue" ? "متأخر" : sla === "due_soon" ? "يستحق قريبًا" : new Date(row.updated_at).toLocaleDateString("ar-SA-u-nu-latn-ca-gregory")}</span>
    </div>
  </button>;
}

export default function RequestsClient({ isAdmin }: { isAdmin: boolean }) {
  const [rows, setRows] = useState<RequestRow[]>([]);
  const [assignees, setAssignees] = useState<Assignee[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  const [filter, setFilter] = useState("active");
  const [queryText, setQueryText] = useState("");
  const [view, setView] = useState<ViewMode>(isAdmin ? "board" : "list");
  const [selected, setSelected] = useState<RequestRow | null>(null);
  const [events, setEvents] = useState<EventRow[]>([]);
  const [activityLoading, setActivityLoading] = useState(false);
  const [comment, setComment] = useState("");
  const [internal, setInternal] = useState(false);
  const [createOpen, setCreateOpen] = useState(false);
  const [title, setTitle] = useState("");
  const [body, setBody] = useState("");
  const [category, setCategory] = useState("general");
  const [priority, setPriority] = useState("normal");
  const [urgentReason, setUrgentReason] = useState("");
  const [referenceType, setReferenceType] = useState("");
  const [referenceId, setReferenceId] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const deepLinkHandled = useRef(false);
  const [adminStatus, setAdminStatus] = useState("in_progress");
  const [adminResponse, setAdminResponse] = useState("");
  const [adminResolution, setAdminResolution] = useState("");
  const [adminNote, setAdminNote] = useState("");
  const [adminPriority, setAdminPriority] = useState("normal");
  const [adminCategory, setAdminCategory] = useState("general");
  const [adminAssignee, setAdminAssignee] = useState("");
  const [adminDueAt, setAdminDueAt] = useState("");

  const load = useCallback(async () => {
    setLoading(true);
    setLoadError("");
    try {
      const response = await fetch("/api/requests", { cache: "no-store" });
      const result = await response.json().catch(() => ({}));
      if (!response.ok || !Array.isArray(result.requests)) throw new Error();
      setRows(result.requests);
      setAssignees(Array.isArray(result.assignees) ? result.assignees : []);
      setSelected(current => current ? result.requests.find((row: RequestRow) => row.id === current.id) || null : null);
    } catch {
      setLoadError("تعذر تحميل مركز الطلبات. أعد المحاولة دون الاعتماد على أرقام قديمة.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { void load(); }, [load]);

  const loadActivity = useCallback(async (id: string) => {
    setActivityLoading(true);
    try {
      const response = await fetch(`/api/requests/${id}/activity`, { cache: "no-store" });
      const result = await response.json().catch(() => ({}));
      if (!response.ok || !Array.isArray(result.events)) throw new Error();
      setEvents(result.events);
    } catch {
      setEvents([]);
      setNotice("تعذر تحميل سجل الطلب");
    } finally {
      setActivityLoading(false);
    }
  }, []);

  const openRequest = useCallback((row: RequestRow) => {
    setSelected(row);
    setComment("");
    setInternal(false);
    setAdminStatus(allowedRequestTransitions("admin", row.status)[0] || row.status);
    setAdminResponse(row.response || "");
    setAdminResolution(row.resolution_summary || "");
    setAdminNote("");
    setAdminPriority(row.priority || "normal");
    setAdminCategory(row.category || "general");
    setAdminAssignee(row.assigned_to || "");
    setAdminDueAt(requestDueToRiyadhInput(row.due_at));
    void loadActivity(row.id);
  }, [loadActivity]);

  useEffect(() => {
    if (deepLinkHandled.current || !rows.length) return;
    deepLinkHandled.current = true;
    const requestId = new URLSearchParams(window.location.search).get("request");
    const linked = requestId ? rows.find(row => row.id === requestId) : undefined;
    if (linked) openRequest(linked);
  }, [openRequest, rows]);

  const counts = useMemo(() => ({
    all: rows.length,
    action: rows.filter(row => isAdmin ? ["pending", "reopened"].includes(row.status) : row.status === "needs_info").length,
    active: rows.filter(row => isOpenRequest(row)).length,
    overdue: rows.filter(row => requestSlaState(row) === "overdue").length,
    completed: rows.filter(row => ["completed", "closed"].includes(row.status)).length,
  }), [rows, isAdmin]);

  const visible = useMemo(() => rows.filter(row => {
    const matchesText = !queryText.trim() || `${row.title} ${row.requester_name || ""} ${categories[row.category] || ""}`.toLowerCase().includes(queryText.trim().toLowerCase());
    if (!matchesText) return false;
    if (filter === "all") return true;
    if (filter === "action") return isAdmin ? ["pending", "reopened"].includes(row.status) : row.status === "needs_info";
    if (filter === "overdue") return requestSlaState(row) === "overdue";
    if (filter === "completed") return ["completed", "closed"].includes(row.status);
    return isOpenRequest(row);
  }), [rows, queryText, filter, isAdmin]);

  async function submitRequest() {
    if (title.trim().length < 3) { setNotice("اكتب عنوانًا واضحًا للطلب"); return; }
    if (priority === "urgent" && urgentReason.trim().length < 5) { setNotice("اكتب سبب أولوية الطلب العاجلة"); return; }
    setBusy(true);
    try {
      const form = new FormData();
      form.set("title", title); form.set("body", body);
      form.set("category", category); form.set("priority", priority); form.set("urgent_reason", urgentReason);
      if (referenceType) form.set("reference_type", referenceType);
      if (referenceId) form.set("reference_id", referenceId);
      if (file) form.set("file", file);
      const response = await fetch("/api/requests", { method: "POST", body: form });
      const result = await response.json().catch(() => ({}));
      if (!response.ok) { setNotice(result.error || "تعذر إرسال الطلب"); return; }
      setTitle(""); setBody(""); setCategory("general"); setPriority("normal"); setUrgentReason(""); setReferenceType(""); setReferenceId(""); setFile(null);
      if (fileRef.current) fileRef.current.value = "";
      setCreateOpen(false); setNotice("تم إرسال الطلب وسيظهر كل تحديث داخل سجله");
      await load();
    } catch { setNotice("تعذر الاتصال أثناء إرسال الطلب"); }
    finally { setBusy(false); }
  }

  async function saveAdminAction() {
    if (!selected) return;
    setBusy(true);
    try {
      const form = new FormData();
      form.set("status", adminStatus); form.set("response", adminResponse); form.set("resolution_summary", adminResolution);
      form.set("admin_note", adminNote); form.set("priority", adminPriority); form.set("category", adminCategory);
      form.set("assigned_to", adminAssignee); if (adminDueAt) form.set("due_at", riyadhInputToIso(adminDueAt));
      const response = await fetch(`/api/requests/${selected.id}`, { method: "PATCH", body: form });
      const result = await response.json().catch(() => ({}));
      if (!response.ok) { setNotice(result.error || "تعذر تحديث الطلب"); return; }
      setNotice("تم تحديث الطلب وإبلاغ المندوب"); setAdminNote("");
      await load(); await loadActivity(selected.id);
    } catch { setNotice("تعذر الاتصال أثناء تحديث الطلب"); }
    finally { setBusy(false); }
  }

  async function addComment(action: "reopen" | "close" | null = null) {
    if (!selected || comment.trim().length < 2) { setNotice("اكتب تعليقًا واضحًا"); return; }
    setBusy(true);
    try {
      const response = await fetch(`/api/requests/${selected.id}/activity`, {
        method: "POST", headers: { "content-type": "application/json" },
        body: JSON.stringify({ message: comment, visibility: internal ? "admin" : "shared", reopen: action === "reopen", close: action === "close" }),
      });
      const result = await response.json().catch(() => ({}));
      if (!response.ok) { setNotice(result.error || "تعذر إضافة التعليق"); return; }
      setComment(""); setInternal(false); setNotice(action === "reopen" ? "تمت إعادة فتح الطلب" : action === "close" ? "تم تأكيد إغلاق الطلب" : "تمت إضافة التحديث");
      await load(); await loadActivity(selected.id);
    } catch { setNotice("تعذر الاتصال أثناء إضافة التحديث"); }
    finally { setBusy(false); }
  }

  async function cancelRequest() {
    if (!selected || !window.confirm(`إلغاء الطلب «${selected.title}»؟`)) return;
    setBusy(true);
    try {
      const response = await fetch(`/api/requests/${selected.id}/cancel`, { method: "POST" });
      const result = await response.json().catch(() => ({}));
      if (!response.ok) { setNotice(result.error || "تعذر إلغاء الطلب"); return; }
      setNotice("تم إلغاء الطلب"); setSelected(null); await load();
    } catch { setNotice("تعذر الاتصال أثناء إلغاء الطلب"); }
    finally { setBusy(false); }
  }

  return <div className="space-y-4">
    {notice && <div role="status" aria-live="polite" className={`flex items-center justify-between gap-3 rounded-2xl px-4 py-2.5 text-sm ${TONE.ok}`}><span>{notice}</span><button type="button" onClick={() => setNotice("")} aria-label="إخفاء" className="grid h-8 w-8 shrink-0 place-items-center rounded-xl hover:bg-[var(--surface)]"><Icon name="x" size={15} /></button></div>}
    {loadError && <Note tone="bad" className="flex flex-wrap items-center gap-3">{loadError}<button type="button" className="es-btn-soft !min-h-10 text-[13px]" onClick={() => void load()}>إعادة المحاولة</button></Note>}

    <div className="grid grid-cols-2 gap-3 md:grid-cols-5">
      {[
        ["الطلبات النشطة", counts.active, "active", "clock"],
        [isAdmin ? "تحتاج قرارًا" : "تحتاج ردك", counts.action, "action", "alert"],
        ["متأخرة", counts.overdue, "overdue", "warn"],
        ["مكتملة", counts.completed, "completed", "check"],
        ["الإجمالي", counts.all, "all", "all"],
      ].map(([label, value, key, icon]) => <button type="button" key={String(key)} onClick={() => setFilter(String(key))} aria-pressed={filter === key} className={`es-card min-h-24 !p-4 text-right transition ${filter === key ? "es-hero text-white" : "hover:bg-[var(--surface-2)]"}`}><div className={`flex items-center justify-between text-[12px] ${filter === key ? "text-white/80" : "text-[var(--muted)]"}`}><span>{label}</span><Icon name={String(icon)} size={16} /></div><div className={`es-num es-num-md mt-2 ${filter === key ? "!text-white" : ""}`}>{value}</div></button>)}
    </div>

    <div className="es-card !p-3 sm:!p-4">
      <div className="flex flex-col gap-3 lg:flex-row lg:items-center">
        <div className="flex-1"><input className={FIELD} aria-label="بحث في الطلبات" value={queryText} onChange={event => setQueryText(event.target.value)} placeholder="ابحث بالعنوان أو المندوب أو التصنيف" /></div>
        <div className="flex flex-wrap gap-2">
          {isAdmin && <div className="es-tabs"><button type="button" aria-pressed={view === "board"} className="es-tabpill !h-11 !bg-[var(--surface-2)] aria-pressed:!bg-[var(--surface-3)]" onClick={() => setView("board")}>عرض المراحل</button><button type="button" aria-pressed={view === "list"} className="es-tabpill !h-11 !bg-[var(--surface-2)] aria-pressed:!bg-[var(--surface-3)]" onClick={() => setView("list")}>قائمة</button></div>}
          {!isAdmin && <button type="button" onClick={() => setCreateOpen(true)} className="es-btn-accent"><Icon name="new-visit" size={18} />طلب جديد</button>}
        </div>
      </div>
    </div>

    {loading ? <div className="grid gap-3 md:grid-cols-3">{[1, 2, 3].map(item => <div key={item} className="es-shimmer h-36 rounded-[24px]" />)}</div> : view === "board" && isAdmin ?
      <div className="grid gap-4 xl:grid-cols-4">{boardColumns.map(column => { const items = visible.filter(row => column.statuses.includes(row.status)); return <section key={column.key} className="rounded-[26px] bg-[var(--surface-2)] p-3"><div className="mb-3 flex items-center justify-between px-1"><h2 className={cardTitle}>{column.label}</h2><span className="es-bellcount">{items.length}</span></div><div className="space-y-3">{items.map(row => <RequestCard key={row.id} row={row} isAdmin onOpen={() => openRequest(row)} />)}{!items.length && <div className="rounded-2xl p-5 text-center text-xs text-[var(--muted)]">لا توجد طلبات</div>}</div></section>; })}</div>
      : <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">{visible.map(row => <RequestCard key={row.id} row={row} isAdmin={isAdmin} onOpen={() => openRequest(row)} />)}{!visible.length && <div className="es-card md:col-span-2 xl:col-span-3"><Empty icon="requests" title="لا توجد طلبات مطابقة للفلاتر الحالية" /></div>}</div>}

    {createOpen && <div className="fixed inset-0 z-[80] flex items-end justify-center bg-[color-mix(in_oklab,var(--ink)_40%,transparent)] backdrop-blur-[2px] sm:items-center sm:p-3" role="dialog" aria-modal="true" aria-label="إنشاء طلب جديد"><div className="es-card-in max-h-[94vh] w-full max-w-2xl overflow-auto rounded-t-[28px] bg-[var(--page)] sm:rounded-[28px]"><div className="sticky top-0 z-10 flex items-center justify-between gap-3 bg-[var(--page)] p-5 pb-3"><div><div className="text-[19px] font-semibold text-[var(--ink)]">طلب جديد</div><div className="text-xs text-[var(--muted)]">سيظهر لك المسؤول والموعد وكل تحديث داخل سجل واحد.</div></div><button type="button" onClick={() => setCreateOpen(false)} aria-label="إغلاق" className="es-iconbtn"><Icon name="x" size={18} /></button></div><div className="space-y-4 p-5 pt-2">
      <Note tone="ok">لتوقيع مستند أو ختمه: ارفعه إلى المكتبة ثم اطلب توقيعه من هناك. <a href="/library?view=signreq" className="font-medium underline">فتح المكتبة</a></Note>
      <div className="grid gap-3 sm:grid-cols-2"><div><Lbl>التصنيف</Lbl><select className={FIELD} value={category} onChange={event => setCategory(event.target.value)}>{Object.entries(categories).map(([key, label]) => <option key={key} value={key}>{label}</option>)}</select></div></div>
      <div><Lbl req>عنوان واضح للطلب</Lbl><input className={FIELD} value={title} onChange={event => setTitle(event.target.value)} maxLength={180} placeholder="مثل: توفير عينات للزيارة القادمة" /></div>
      <div><Lbl>التفاصيل والنتيجة المطلوبة</Lbl><textarea className={AREA} value={body} onChange={event => setBody(event.target.value)} rows={5} maxLength={5000} placeholder="اشرح المطلوب وما الذي تعتبره نتيجة مكتملة" /></div>
      <div className="grid gap-3 sm:grid-cols-2"><div><Lbl>الأولوية</Lbl><select className={FIELD} value={priority} onChange={event => setPriority(event.target.value)}>{Object.entries(priorities).map(([key, label]) => <option key={key} value={key}>{label}</option>)}</select></div><div><Lbl>ربط بسجل موجود</Lbl><select className={FIELD} value={referenceType} onChange={event => setReferenceType(event.target.value)}><option value="">بدون ربط</option><option value="doctor">طبيب</option><option value="visit">زيارة</option><option value="plan">خطة</option><option value="product">منتج</option><option value="task">مهمة</option></select></div></div>
      {referenceType && <div><Lbl>معرّف السجل المرتبط</Lbl><input className={FIELD} value={referenceId} onChange={event => setReferenceId(event.target.value)} placeholder="الصق معرّف السجل من النظام" /></div>}
      {priority === "urgent" && <div><Lbl req>سبب الاستعجال</Lbl><textarea className={AREA} value={urgentReason} onChange={event => setUrgentReason(event.target.value)} rows={2} placeholder="لماذا يجب معالجة هذا الطلب خلال 24 ساعة؟" /></div>}
      <div><Lbl>مرفق (اختياري)</Lbl><input ref={fileRef} type="file" accept="application/pdf,image/*,.doc,.docx,.xls,.xlsx,.ppt,.pptx" onChange={event => setFile(event.target.files?.[0] || null)} className="mt-1 block w-full rounded-2xl bg-[var(--field)] p-3 text-sm text-[var(--ink)] file:me-3 file:rounded-xl file:border-0 file:bg-[var(--surface-2)] file:px-3 file:py-1.5 file:text-[13px] file:font-medium file:text-[var(--ink)]" /><div className="mt-1 text-xs text-[var(--muted)]">الحد الأقصى 15 ميجابايت، والملف يبقى محميًا داخل النظام.</div></div>
      <div className="flex gap-2"><button type="button" onClick={() => void submitRequest()} disabled={busy} className="es-btn-accent flex-1 disabled:opacity-50">{busy ? "جارٍ الإرسال…" : "إرسال الطلب"}</button><button type="button" className="es-btn-soft" onClick={() => setCreateOpen(false)}>إلغاء</button></div>
    </div></div></div>}

    {selected && <div className="fixed inset-0 z-[80] bg-[color-mix(in_oklab,var(--ink)_36%,transparent)] backdrop-blur-[2px]" role="dialog" aria-modal="true" aria-label="تفاصيل الطلب"><button type="button" aria-label="إغلاق" onClick={() => setSelected(null)} className="absolute inset-0" /><aside className="es-drawer absolute inset-y-0 left-0 flex w-full max-w-3xl flex-col bg-[var(--page)]"><header className="flex items-start justify-between gap-3 p-4 sm:p-5"><div className="min-w-0"><div className="flex flex-wrap items-center gap-2"><span className="font-mono text-xs font-medium text-[var(--muted)]">#{selected.id.slice(0, 8).toUpperCase()}</span><Pill tone={statusTone(selected.status)}>{requestStatusLabel[selected.status] || selected.status}</Pill><Pill tone={priorityTone[selected.priority] ?? "ok"}>{priorities[selected.priority]}</Pill></div><h2 className="mt-2 text-[19px] font-semibold text-[var(--ink)]">{selected.title}</h2><div className="mt-1 text-xs text-[var(--muted)]">{isAdmin && selected.requester_name ? `${selected.requester_name} · ` : ""}{categories[selected.category]} · آخر تحديث {new Date(selected.updated_at).toLocaleString("ar-SA-u-nu-latn-ca-gregory")}</div></div><button type="button" onClick={() => setSelected(null)} aria-label="إغلاق" className="es-iconbtn"><Icon name="x" size={18} /></button></header>
      <div className="flex-1 overflow-y-auto p-4 pt-0 sm:p-5 sm:pt-0"><div className="grid gap-5 lg:grid-cols-[1fr_0.9fr]"><div className="space-y-4">
        <section className={box}><div className="text-[12px] text-[var(--muted)]">تفاصيل الطلب</div><div className="mt-2 whitespace-pre-wrap text-sm leading-7 text-[var(--ink)]">{selected.body || "لا توجد تفاصيل إضافية"}</div>{selected.urgent_reason && <Note tone="bad" className="mt-3"><b className="font-semibold">سبب الاستعجال:</b> {selected.urgent_reason}</Note>}<div className="mt-3 grid grid-cols-2 gap-2 text-xs"><div className="rounded-2xl bg-[var(--surface-2)] p-3"><span className="text-[var(--muted)]">المسؤول</span><div className="mt-1 font-medium text-[var(--ink)]">{selected.assigned_name || "لم يُعيّن"}</div></div><div className="rounded-2xl bg-[var(--surface-2)] p-3"><span className="text-[var(--muted)]">الموعد</span><div className="mt-1 font-medium text-[var(--ink)]">{selected.due_at ? new Date(selected.due_at).toLocaleString("ar-SA-u-nu-latn-ca-gregory", { timeZone: "Asia/Riyadh" }) : "غير محدد"}</div></div></div>{selected.file_name && <a href={`/api/requests/${selected.id}?kind=original`} className="es-btn-soft mt-3 text-[13px]"><Icon name="file" size={16} />تنزيل المرفق الأصلي</a>}{selected.signed_file_name && <a href={`/api/requests/${selected.id}?kind=signed`} className="es-btn-soft me-2 mt-3 text-[13px] !text-[var(--accent-text)]"><Icon name="check" size={16} />تنزيل ملف الإنجاز</a>}</section>
        {isAdmin && !["cancelled", "closed", "rejected", "completed"].includes(selected.status) && <section className={box}><div className={cardTitle}>قرار وإدارة الطلب</div><div className="mt-3 grid gap-3 sm:grid-cols-2"><div><Lbl>الحالة التالية</Lbl><select className={FIELD} value={adminStatus} onChange={event => setAdminStatus(event.target.value)}>{allowedRequestTransitions("admin", selected.status).map(status => <option key={status} value={status}>{requestStatusLabel[status]}</option>)}</select></div><div><Lbl>المسؤول</Lbl><select className={FIELD} value={adminAssignee} onChange={event => setAdminAssignee(event.target.value)}><option value="">غير معيّن</option>{assignees.map(person => <option key={person.id} value={person.id}>{person.name}</option>)}</select></div><div><Lbl>الأولوية</Lbl><select className={FIELD} value={adminPriority} onChange={event => setAdminPriority(event.target.value)}>{Object.entries(priorities).map(([key, label]) => <option key={key} value={key}>{label}</option>)}</select></div><div><Lbl>التصنيف</Lbl><select className={FIELD} value={adminCategory} onChange={event => setAdminCategory(event.target.value)}>{Object.entries(categories).map(([key, label]) => <option key={key} value={key}>{label}</option>)}</select></div><div><Lbl>موعد الإنجاز</Lbl><input className={FIELD} type="datetime-local" value={adminDueAt} onChange={event => setAdminDueAt(event.target.value)} /></div></div><div className="mt-3"><Lbl>الرد الظاهر للمندوب</Lbl><textarea className={AREA} value={adminResponse} onChange={event => setAdminResponse(event.target.value)} rows={3} placeholder="اكتب القرار أو المعلومات المطلوبة" /></div><div className="mt-3"><Lbl>ملخص التنفيذ</Lbl><textarea className={AREA} value={adminResolution} onChange={event => setAdminResolution(event.target.value)} rows={2} placeholder="مطلوب عند الإكمال أو الإغلاق" /></div><div className="mt-3"><Lbl>ملاحظة داخلية للإدارة</Lbl><textarea className={AREA} value={adminNote} onChange={event => setAdminNote(event.target.value)} rows={2} placeholder="لا تظهر للمندوب" /></div><button type="button" onClick={() => void saveAdminAction()} disabled={busy} className="es-btn-accent mt-3 w-full disabled:opacity-50">{busy ? "جارٍ الحفظ…" : "حفظ وإبلاغ المندوب"}</button></section>}
        {!isAdmin && ["pending", "in_progress", "needs_info"].includes(selected.status) && <button type="button" disabled={busy} onClick={() => void cancelRequest()} className={`es-btn-soft ${INK.bad}`}>إلغاء الطلب</button>}
      </div><div className="space-y-4"><section className={box}><div className="flex items-center justify-between"><div className={cardTitle}>سجل الطلب</div><span className="text-xs text-[var(--muted)]">{events.length} تحديث</span></div><div className="mt-4 space-y-0">{activityLoading ? <div className="text-sm text-[var(--muted)]">جارٍ تحميل السجل…</div> : events.map((event, index) => <div key={event.id} className="relative flex gap-3 pb-5"><div className="relative z-10 mt-1 h-3 w-3 shrink-0 rounded-full bg-[var(--accent-strong)] ring-4 ring-[var(--accent-soft)]" />{index < events.length - 1 && <div className="absolute right-[5px] top-4 h-full w-px bg-[var(--border)]" />}<div className={`min-w-0 flex-1 rounded-2xl p-3 text-[var(--ink)] ${event.visibility === "admin" ? TONE.warn : "bg-[var(--surface-2)]"}`}><div className="flex flex-wrap items-center justify-between gap-2"><span className="text-xs font-semibold">{event.actor_name}{event.visibility === "admin" ? " · داخلي" : ""}</span><span className="text-[10px] text-[var(--muted)]">{new Date(event.created_at).toLocaleString("ar-SA-u-nu-latn-ca-gregory")}</span></div><div className="mt-1 whitespace-pre-wrap text-sm leading-6">{event.message}</div>{event.from_status && event.to_status && event.from_status !== event.to_status && <div className="mt-2 text-[10px] text-[var(--muted)]">{requestStatusLabel[event.from_status as RequestStatus] || event.from_status} ← {requestStatusLabel[event.to_status as RequestStatus] || event.to_status}</div>}</div></div>)}{!activityLoading && !events.length && <div className="text-sm text-[var(--muted)]">لا توجد تحديثات بعد.</div>}</div></section>
        {!['cancelled', 'closed', 'rejected'].includes(selected.status) && <section className={box}><div className={cardTitle}>إضافة تحديث</div><textarea aria-label="التحديث" value={comment} onChange={event => setComment(event.target.value)} rows={3} maxLength={2000} className={`${AREA} mt-3`} placeholder={selected.status === "needs_info" && !isAdmin ? "أرسل المعلومات المطلوبة لإعادة الطلب إلى المراجعة" : selected.status === "completed" && !isAdmin ? "اكتب ملاحظة الإغلاق أو سبب إعادة الفتح" : "اكتب تعليقًا أو تحديثًا"} />{isAdmin && <label className="mt-3 flex min-h-11 items-center gap-2 text-sm font-medium text-[var(--ink)]"><input type="checkbox" className="h-4 w-4 accent-[var(--accent-strong)]" checked={internal} onChange={event => setInternal(event.target.checked)} /> ملاحظة داخلية لا تظهر للمندوب</label>}<div className="mt-3 flex flex-wrap gap-2"><button type="button" disabled={busy} onClick={() => void addComment(null)} className="es-btn-accent flex-1 disabled:opacity-50">إضافة التحديث</button>{!isAdmin && selected.status === "completed" && <><button type="button" disabled={busy} onClick={() => void addComment("close")} className="es-btn-soft !text-[var(--accent-text)]"><Icon name="check" size={16} />تأكيد الإغلاق</button><button type="button" disabled={busy} onClick={() => void addComment("reopen")} className="es-btn-soft">إعادة فتح الطلب</button></>}</div></section>}
      </div></div></div>
    </aside></div>}
  </div>;
}
