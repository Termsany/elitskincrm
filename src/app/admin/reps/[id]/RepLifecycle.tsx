"use client";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { FIELD } from "../RepParts";

type Counts = { visits: number; visitItems: number; visitAttachments: number; plans: number; planItems: number; serviceRequests: number; doctorRequests: number; sales: number; targets: number; productAssignments: number; taskAssignments: number; tasks: number; taskComments: number; taskAttachments: number; notifications: number; sessions: number; annualSalesTarget: number; forecastSales: number; targetYears: number; targetVersions: number; targetMonths: number; targetLines: number; targetOverrides: number; forecastLateExceptions: number };
const labels: Record<keyof Counts, string> = { visits: "الزيارات", visitItems: "تفاصيل العينات/المنتجات", visitAttachments: "مرفقات الزيارات", plans: "الخطط", planItems: "عناصر الخطط", serviceRequests: "طلبات الخدمات", doctorRequests: "طلبات الأطباء", sales: "سجلات المبيعات الشهرية", targets: "الأهداف", productAssignments: "تخصيصات المنتجات", taskAssignments: "إسنادات المهام", tasks: "المهام الخاصة غير المشتركة", taskComments: "تعليقات المندوب", taskAttachments: "مرفقات المهام الخاصة", notifications: "إشعاراته", sessions: "جلسات الدخول", annualSalesTarget: "الهدف السنوي (ريال)", forecastSales: "المبيعات المعتمدة", targetYears: "الأهداف السنوية", targetVersions: "نسخ توزيع الأهداف", targetMonths: "التوزيع الشهري", targetLines: "تفاصيل الأهداف", targetOverrides: "تعديلات الأهداف الشهرية", forecastLateExceptions: "استثناءات التوقعات المتأخرة" };
const NEW_KEYS = ["forecastSales", "targetYears", "targetVersions", "targetMonths", "targetLines", "targetOverrides", "forecastLateExceptions"];
const DANGER = "inline-flex min-h-11 items-center justify-center rounded-[14px] bg-[var(--danger)] px-4 text-sm font-semibold text-white disabled:opacity-40";

/** The owner stops or restores a rep's account (the one way to do it), or wipes his operational records after typing his name. */
export default function RepLifecycle({ repId, name, active }: { repId: string; name: string; active: boolean }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false), [message, setMessage] = useState(""), [confirm, setConfirm] = useState(false), [resetOpen, setResetOpen] = useState(false);
  const [counts, setCounts] = useState<Counts | null>(null), [blocker, setBlocker] = useState<string | null>(null), [enteredName, setEnteredName] = useState(""), [phrase, setPhrase] = useState("");
  const endpoint = `/api/admin/reps/${repId}/lifecycle`;
  async function call(method: "PATCH" | "POST", body: object, fallback: string) {
    const r = await fetch(endpoint, { method, headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
    const j = await r.json().catch(() => null); if (!r.ok) throw new Error(j?.error || fallback); return j;
  }
  async function changeStatus(action: "deactivate" | "reactivate") {
    setBusy(true); setMessage("");
    try { await call("PATCH", { action }, "تعذر تحديث الحساب"); setMessage(action === "deactivate" ? "أُوقف الحساب وأُلغيت جلسات دخوله، والسجلات محفوظة" : "أُعيد تفعيل الحساب"); setConfirm(false); router.refresh(); }
    catch (e) { setMessage(e instanceof Error ? e.message : "تعذر تحديث الحساب"); } finally { setBusy(false); }
  }
  async function preview() {
    setBusy(true); setMessage("");
    try {
      const j = await call("POST", { action: "preview" }, "تعذر تحميل معاينة البيانات");
      setCounts(j.counts); setBlocker(j.blocker || null);
      if (!j.blocker && (!j.counts || NEW_KEYS.some(k => !Number.isFinite(Number(j.counts[k]))))) setBlocker("معاينة التصفير لا تشمل سجلات الأهداف والمبيعات الجديدة؛ التصفير معطل حتى تحديث خدمة الحساب.");
      setEnteredName(""); setPhrase(""); setResetOpen(true);
    } catch (e) { setMessage(e instanceof Error ? e.message : "تعذر تحميل المعاينة"); } finally { setBusy(false); }
  }
  async function reset() {
    if (!counts) return; setBusy(true); setMessage("");
    try { await call("POST", { action: "reset", enteredName, phrase, expectedCounts: counts }, "تعذر تصفير البيانات"); setResetOpen(false); setCounts(null); setBlocker(null); setMessage("صُفّرت البيانات التشغيلية، والحساب والملف وسجل التدقيق محفوظة"); router.refresh(); }
    catch (e) { setMessage(e instanceof Error ? e.message : "تعذر تصفير البيانات"); } finally { setBusy(false); }
  }
  return <section className="es-card es-card-in" style={{ animationDelay: "180ms" }}>
    <h2 className="es-card-title">إيقاف الحساب أو تصفيره</h2>
    <p className="es-card-sub mt-1">الإيقاف يمنع الدخول ويحفظ السجلات. التصفير يحذف سجلاته التشغيلية ويُبقي ملفه وسجل التدقيق.</p>
    <div className="mt-4 flex flex-wrap gap-2">
      {active ? <button type="button" className="es-btn-soft" disabled={busy} onClick={() => setConfirm(true)}>إيقاف الحساب</button>
        : <button type="button" className="es-btn-accent" disabled={busy} onClick={() => void changeStatus("reactivate")}>إعادة التفعيل</button>}
      <button type="button" className="es-btn-soft !text-[var(--danger)]" disabled={busy} onClick={() => void preview()}>تصفير البيانات التشغيلية</button>
    </div>
    {message && <p role="status" aria-live="polite" className="mt-3 rounded-2xl bg-[var(--surface-2)] p-3 text-[13px] text-[var(--ink)]">{message}</p>}
    {confirm && <Modal label="rep-stop-title" onClose={() => setConfirm(false)}>
      <h2 id="rep-stop-title" className="text-lg font-semibold text-[var(--ink)]">إيقاف حساب {name}؟</h2>
      <p className="mt-2 text-[13.5px] text-[var(--ink-soft)]">لن يستطيع الدخول ويخرج من قائمة النشطين. لا تُحذف زياراته ولا خططه ولا بقية سجلاته.</p>
      <div className="mt-4 flex gap-2"><button type="button" className={DANGER} disabled={busy} onClick={() => void changeStatus("deactivate")}>{busy ? "جارٍ التنفيذ…" : "تأكيد الإيقاف"}</button>
        <button type="button" className="es-btn-soft" disabled={busy} onClick={() => setConfirm(false)}>إلغاء</button></div>
    </Modal>}
    {resetOpen && counts && <Modal label="rep-reset-title" wide onClose={() => { setResetOpen(false); setCounts(null); setBlocker(null); }}>
      <h2 id="rep-reset-title" className="text-lg font-semibold text-[var(--danger)]">تصفير بيانات {name}</h2>
      <p className="mt-2 text-[13.5px] text-[var(--ink-soft)]">حذف نهائي لا يُسترجع من الواجهة. يُوقف الحساب وتُلغى جلسات دخوله. يبقى الملف الوظيفي وسجل التدقيق والأطباء والمنتجات. المهام المشتركة مع مناديب آخرين لا تُحذف، ويُزال إسناده منها فقط.</p>
      <div className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-3">{(Object.keys(labels) as (keyof Counts)[]).map(k => <div key={k} className="flex items-baseline justify-between gap-2 rounded-xl bg-[var(--surface-2)] px-2.5 py-2 text-[12.5px]"><span className="truncate text-[var(--muted)]">{labels[k]}</span><b className="tabular-nums text-[var(--ink)]">{counts[k]}</b></div>)}</div>
      <label className="mt-3 block text-[12px] text-[var(--muted)]">اكتب اسم المندوب كما هو<input aria-label="اسم المندوب للتأكيد" value={enteredName} onChange={e => setEnteredName(e.target.value)} autoComplete="off" className={`${FIELD} mt-1`} /></label>
      <label className="mt-2 block text-[12px] text-[var(--muted)]">اكتب «تصفير»<input aria-label="كلمة تصفير للتأكيد" value={phrase} onChange={e => setPhrase(e.target.value)} autoComplete="off" className={`${FIELD} mt-1`} /></label>
      {blocker && <p role="alert" className="mt-2 text-[13px] text-[var(--danger)]">{blocker}</p>}
      {message && <p role="alert" className="mt-2 text-[13px] text-[var(--danger)]">{message}</p>}
      <div className="mt-4 flex flex-wrap gap-2"><button type="button" className={DANGER} disabled={busy || !!blocker || enteredName !== name || phrase !== "تصفير"} onClick={() => void reset()}>{busy ? "جارٍ التصفير…" : "تصفير نهائي"}</button>
        <button type="button" className="es-btn-soft" disabled={busy} onClick={() => { setResetOpen(false); setCounts(null); setBlocker(null); }}>إلغاء</button></div>
    </Modal>}
  </section>;
}

function Modal({ label, wide, onClose, children }: { label: string; wide?: boolean; onClose: () => void; children: React.ReactNode }) {
  return <div className="fixed inset-0 z-[70] grid place-items-center overflow-y-auto bg-black/50 p-4" onClick={e => { if (e.target === e.currentTarget) onClose(); }}>
    <div role="dialog" aria-modal="true" aria-labelledby={label} className={`es-fade my-4 w-full rounded-[24px] bg-[var(--surface)] p-5 shadow-xl ${wide ? "max-w-2xl" : "max-w-md"}`}>{children}</div>
  </div>;
}
