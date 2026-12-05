"use client";
import { useEffect, useMemo, useState } from "react";
import { Icon } from "@/components/Icon";
import { ACCENT_SM, DANGER_SM, FIELD, FIELD_SM, Head, LABEL, Note, OVERLAY, Pill as TonePill, SHEET, SOFT_SM, TONE, type Tone } from "@/components/ui";
import { useToast } from "@/components/Toast";

type Form = { name: string; clinic_name: string; city: string; specialty: string; classification: string; phone: string; email: string };
type R = { id: string; kind: string; status: string; payload: Form; requester_id: string; requester_name: string; doctor_id: string | null; doctor_name: string | null; admin_note: string; created_at: string };
type Tab = "pending" | "approved" | "rejected" | "all";
const empty: Form = { name: "", clinic_name: "", city: "", specialty: "", classification: "", phone: "", email: "" };
const fields: Array<[keyof Form, string]> = [["name", "اسم الطبيب"], ["clinic_name", "اسم العيادة"], ["city", "المدينة أو المنطقة"], ["specialty", "التخصص"], ["phone", "الجوال"], ["email", "البريد الإلكتروني"]];
const PAGE = 12;
const day = (d: string) => new Intl.DateTimeFormat("ar-EG-u-nu-latn", { day: "numeric", month: "short", timeZone: "Asia/Riyadh" }).format(new Date(d));
const STATUS: Record<string, [string, Tone]> = { pending: ["معلّق", "warn"], approved: ["مقبول", "ok"], rejected: ["مرفوض", "bad"] };
const Pill = ({ s }: { s: string }) => { const [l, t] = STATUS[s] || [s, "mute"]; return <TonePill tone={t}>{l}</TonePill>; };
const Kind = ({ k }: { k: string }) => <span className={`inline-flex shrink-0 items-center gap-1 rounded-lg px-1.5 py-0.5 text-[11px] font-medium ${k === "create" ? TONE.ok : TONE.mute}`}><Icon name={k === "create" ? "new-visit" : "edit"} size={12} />{k === "create" ? "جديد" : "تعديل"}</span>;

/** Doctor add / edit requests: pending ones as compact action cards, decided ones as one-line rows that expand. */
export default function DoctorRequestsClient() {
  const toast = useToast();
  const [rows, setRows] = useState<R[]>([]); const [busy, setBusy] = useState(""); const [note, setNote] = useState<Record<string, string>>({});
  const [editing, setEditing] = useState<R | null>(null); const [form, setForm] = useState<Form>(empty); const [message, setMessage] = useState("");
  const [tab, setTab] = useState<Tab>("pending"); const [q, setQ] = useState(""); const [open, setOpen] = useState<string | null>(null); const [limit, setLimit] = useState(PAGE);
  const [noteFor, setNoteFor] = useState<string | null>(null);
  async function load() { const r = await fetch("/api/doctor-requests", { cache: "no-store" }); const j = await r.json(); setRows(j.requests || []); }
  useEffect(() => { void load(); }, []);
  const counts = useMemo(() => ({ pending: rows.filter(r => r.status === "pending").length, approved: rows.filter(r => r.status === "approved").length, rejected: rows.filter(r => r.status === "rejected").length, all: rows.length }), [rows]);
  useEffect(() => { if (rows.length && !counts.pending && tab === "pending") setTab("all"); }, [rows.length]); // eslint-disable-line react-hooks/exhaustive-deps
  const shown = useMemo(() => rows.filter(r => (tab === "all" || r.status === tab) && (!q.trim() || `${r.payload?.name} ${r.payload?.clinic_name} ${r.payload?.city} ${r.requester_name} ${r.doctor_name || ""}`.toLowerCase().includes(q.trim().toLowerCase()))), [rows, tab, q]);

  const setField = (k: keyof Form, v: string) => setForm(f => ({ ...f, [k]: v }));
  function openEdit(r: R) { setEditing(r); setForm({ ...empty, ...(r.payload || {}) }); setMessage(""); }
  async function patch(id: string, body: Record<string, unknown>) {
    setBusy(id); const r = await fetch(`/api/doctor-requests/${id}`, { method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
    const j = await r.json().catch(() => null); setBusy(""); return r.ok ? null : (j?.error || "تعذر الحفظ");
  }
  async function save(status?: "approved" | "rejected") {
    if (!editing) return; setMessage("");
    const e = await patch(editing.id, { status, payload: form, admin_note: note[editing.id] || "" });
    if (e) { setMessage(e); return; } setEditing(null); await load();
  }
  async function approveDirect(r: R) { const e = await patch(r.id, { status: "approved", payload: r.payload, admin_note: note[r.id] || "" }); if (e) toast(e, "error"); else { toast(`تمت إضافة ${r.payload?.name || "الطبيب"}`, "success"); await load(); } }
  async function reject(id: string) { const e = await patch(id, { status: "rejected", admin_note: note[id] || "" }); if (e) toast(e, "error"); else { setNoteFor(null); setEditing(null); toast("تم رفض الطلب", "success"); await load(); } }

  const facts = (p: Form) => [p.clinic_name, p.city, p.specialty, p.classification ? `Class ${p.classification}` : "", p.phone].filter(Boolean);

  return <section className="mt-2 overflow-hidden rounded-[24px] bg-[var(--surface)]">
    <div className="flex flex-wrap items-center justify-between gap-2 p-4 pb-3">
      <div className="min-w-0"><h2 className="es-card-title">طلبات الأطباء والعيادات</h2><div className="es-card-sub">إضافة طبيب جديد أو تعديل بياناته. وافق بضغطة واحدة، أو عدّل البيانات قبل الموافقة.</div></div>
      <input value={q} onChange={e => { setQ(e.target.value); setLimit(PAGE); }} placeholder="بحث بالاسم أو العيادة أو المندوب" aria-label="بحث في طلبات الأطباء" className={`${FIELD_SM} !h-10 w-full sm:w-64`} />
    </div>
    <div className="es-tabs border-b border-[var(--border)] px-4 pb-3">{([["pending", "المعلّقة"], ["approved", "المقبولة"], ["rejected", "المرفوضة"], ["all", "الكل"]] as Array<[Tab, string]>).map(([t, l]) =>
      <button key={t} type="button" onClick={() => { setTab(t); setLimit(PAGE); setOpen(null); }} aria-pressed={tab === t} className="es-tabpill !bg-[var(--surface-2)] aria-pressed:!bg-[var(--surface-3)]">
        {l} <span className={`rounded-full px-1.5 text-[11px] tabular-nums ${t === "pending" && counts.pending ? TONE.warn : "text-[var(--muted)]"}`}>{counts[t]}</span></button>)}</div>

    <div className="divide-y divide-[var(--border)]">
      {shown.slice(0, limit).map(r => { const p = r.payload || empty, pending = r.status === "pending", isOpen = open === r.id;
        if (pending) return <div key={r.id} className="p-3 sm:px-4">
          <div className="flex flex-wrap items-start gap-2 sm:flex-nowrap">
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-1.5"><Kind k={r.kind} /><b className="text-sm font-medium text-[var(--ink)]">{p.name || r.doctor_name || "—"}</b>{r.kind !== "create" && r.doctor_name && r.doctor_name !== p.name && <span className="text-[11px] text-[var(--muted)]">(كان: {r.doctor_name})</span>}</div>
              <div className="mt-0.5 truncate text-[12px] text-[var(--ink-soft)]" title={facts(p).join(" · ")}>{facts(p).join(" · ") || "—"}</div>
              <div className="text-[11px] text-[var(--muted)]">{r.requester_name} · {day(r.created_at)}</div>
            </div>
            <div className="flex w-full shrink-0 gap-1.5 sm:w-auto">
              <button type="button" disabled={busy === r.id} onClick={() => void approveDirect(r)} className={`${ACCENT_SM} flex-1 sm:flex-none`}><Icon name="check" size={14} />موافقة</button>
              <button type="button" disabled={busy === r.id} onClick={() => openEdit(r)} className={`${SOFT_SM} flex-1 sm:flex-none`}><Icon name="edit" size={14} />تعديل</button>
              <button type="button" disabled={busy === r.id} onClick={() => setNoteFor(noteFor === r.id ? null : r.id)} aria-expanded={noteFor === r.id} className={`${DANGER_SM} flex-1 sm:flex-none`}><Icon name="x" size={14} />رفض</button>
            </div>
          </div>
          {noteFor === r.id && <div className="mt-2 flex gap-1.5"><input autoFocus value={note[r.id] || ""} onChange={e => setNote({ ...note, [r.id]: e.target.value })} aria-label="سبب الرفض" placeholder="سبب الرفض للمندوب (اختياري)" className={`${FIELD_SM} flex-1`} />
            <button type="button" disabled={busy === r.id} onClick={() => void reject(r.id)} className={DANGER_SM}>تأكيد الرفض</button></div>}
        </div>;
        return <div key={r.id}>
          <button type="button" onClick={() => setOpen(isOpen ? null : r.id)} aria-expanded={isOpen} className="flex w-full items-center gap-2 px-3 py-2.5 text-right text-sm transition hover:bg-[var(--surface-2)] sm:px-4">
            <Kind k={r.kind} /><b className="min-w-0 truncate font-medium text-[var(--ink)]" dir="auto">{p.name || r.doctor_name || "—"}</b>
            <span className="hidden min-w-0 flex-1 truncate text-[12px] text-[var(--muted)] sm:block">{[p.clinic_name, p.city].filter(Boolean).join(" · ")}</span>
            <span className="ms-auto shrink-0 text-[11px] text-[var(--muted)] sm:ms-0">{r.requester_name.split(" ")[0]} · {day(r.created_at)}</span>
            <Pill s={r.status} /><span aria-hidden className={`shrink-0 text-[var(--muted)] transition ${isOpen ? "-rotate-90" : ""}`}><Icon name="chevron-left" size={16} /></span>
          </button>
          {isOpen && <div className="grid grid-cols-2 gap-x-4 gap-y-1 bg-[var(--surface-2)] px-4 py-3 text-[12px] text-[var(--ink)] sm:grid-cols-4">{([["العيادة", p.clinic_name], ["المدينة", p.city], ["التخصص", p.specialty], ["Class", p.classification], ["الجوال", p.phone], ["البريد", p.email]] as Array<[string, string]>).map(([l, v]) =>
            <div key={l} className="min-w-0"><span className="text-[var(--muted)]">{l}: </span><b className="break-words font-medium" dir="auto">{v || "—"}</b></div>)}
            {r.admin_note && <div className="col-span-full text-[var(--muted)]">ملاحظة: {r.admin_note}</div>}</div>}
        </div>;
      })}
      {!shown.length && <div className="p-8 text-center text-sm text-[var(--muted)]">{tab === "pending" ? "لا توجد طلبات معلّقة" : "لا توجد طلبات"}</div>}
    </div>
    {shown.length > limit && <button type="button" onClick={() => setLimit(limit + PAGE)} className="w-full border-t border-[var(--border)] py-3 text-xs font-medium text-[var(--muted)] hover:text-[var(--ink)]">عرض {Math.min(PAGE, shown.length - limit)} أخرى من {shown.length - limit}</button>}

    {editing && <div className={`${OVERLAY} z-50`} onClick={() => setEditing(null)}><div onClick={e => e.stopPropagation()} className={`${SHEET} max-w-2xl`}>
      <Head title="مراجعة طلب الطبيب" sub="عدّل البيانات قبل اعتمادها عند الحاجة." className="mb-4"><button type="button" aria-label="إغلاق" className="es-iconbtn es-iconbtn-sm" onClick={() => setEditing(null)}><Icon name="x" size={17} /></button></Head>
      <div className="grid gap-3 md:grid-cols-2">{fields.map(([k, l]) => <label key={k} className="block"><span className={LABEL}>{l}</span><input type={k === "email" ? "email" : k === "phone" ? "tel" : "text"} value={form[k]} onChange={e => setField(k, e.target.value)} className={FIELD} /></label>)}
        <label className="block"><span className={LABEL}>التصنيف</span><select value={form.classification} onChange={e => setField("classification", e.target.value)} className={FIELD}><option value="">بدون تصنيف</option><option value="A">A</option><option value="B">B</option><option value="C">C</option></select></label>
        <label className="block md:col-span-2"><span className={LABEL}>ملاحظة للمندوب</span><input value={note[editing.id] || ""} onChange={e => setNote({ ...note, [editing.id]: e.target.value })} placeholder="اختياري" className={FIELD} /></label></div>
      {message && <Note tone="bad" className="mt-3">{message}</Note>}
      <div className="mt-4 flex flex-wrap gap-2"><button type="button" disabled={busy === editing.id} onClick={() => void save("approved")} className="es-btn-accent disabled:opacity-50">حفظ والموافقة</button><button type="button" disabled={busy === editing.id} onClick={() => void save()} className="es-btn-soft disabled:opacity-50">حفظ التعديل فقط</button><button type="button" disabled={busy === editing.id} onClick={() => void reject(editing.id)} className={`${DANGER_SM} !h-11 !rounded-[14px] !px-4 !text-sm`}>رفض الطلب</button></div>
    </div></div>}
  </section>;
}
