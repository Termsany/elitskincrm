"use client";
import { useCallback, useEffect, useMemo, useState } from "react";
import { Icon } from "@/components/Icon";
import { useToast } from "@/components/Toast";
import { ACCENT_SM, FIELD_SM, INK, Note, Pill, Shimmer, TD, TH } from "@/components/office/kit";
import { sar, Card } from "./kit";

type Link = { client_id: number; name: string; unpaid: number; overdue: number; invoices: number; oldest: number | null; rep_id: string | null; clinic_id: string | null; linked: boolean;
  suggestion: { clinic_id: string; clinic_name: string; rep_id: string | null; rep_name: string | null; score: number; docs: number } | null;
  better: { clinic_id: string; clinic_name: string; rep_id: string | null; rep_name: string | null; docs: number } | null; clinic_docs: number | null;
  last_followup: { result: string; promise_date: string | null; note: string; created_at: string; rep_name: string } | null };
type LinksData = { reps: Array<{ id: string; name: string }>; clinics: Array<{ id: string; name: string; city: string; docs: number }>; clients: Link[] };
const RL: Record<string, string> = { contacted: "تم التواصل", promised: "وعد بالدفع", partial: "دفع جزئي", paid: "دفع", disputed: "معترض", no_answer: "لم يرد" };

/** AR tab: route every Daftra customer to the rep who follows up the collection. */
export function ClientLinks() {
  const toast = useToast();
  const [d, setD] = useState<LinksData | null>(null);
  const load = useCallback(() => fetch("/api/admin/finance/links", { cache: "no-store" }).then(r => r.ok ? r.json() : null).then(j => j && setD(j)).catch(() => {}), []);
  useEffect(() => { void load(); }, [load]);
  const unlinked = useMemo(() => d?.clients.filter(c => !c.rep_id && c.unpaid > 0) || [], [d]);
  const sugg = useMemo(() => d?.clients.filter(c => (!c.linked && c.suggestion) || c.better).length || 0, [d]);
  const [all, setAll] = useState(false);
  const noClinic = useMemo(() => d?.clients.filter(c => !c.clinic_id).length || 0, [d]);
  async function set(c: Link, rep_id: string | null, clinic_id: string | null) {
    setD(x => x && { ...x, clients: x.clients.map(y => y.client_id === c.client_id ? { ...y, rep_id, clinic_id, linked: !!(rep_id || clinic_id) } : y) });
    const r = await fetch("/api/admin/finance/links", { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ client_id: c.client_id, rep_id, clinic_id }) });
    if (!r.ok) { toast("تعذر الحفظ", "error"); void load(); } else toast(rep_id ? "تم ربط العميل بالمندوب وسيظهر في صفحته" : "تمت إزالة الربط", "success");
  }
  async function auto() { const r = await fetch("/api/admin/finance/links", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ action: "auto" }) }); const j = await r.json().catch(() => null); if (r.ok) { toast(`تم ربط ${j.linked} عميل تلقائيًا، يُرجى مراجعتهم`, "success"); void load(); } else toast("تعذر الربط", "error"); }
  if (!d) return <Shimmer n={1} h="h-40" />;
  return <Card title="ربط عملاء دفترة بالعيادات والمناديب" hint="اربط كل عميل في دفترة بالعيادة والمندوب المسؤول. بالعيادة: يعرض ملف الطبيب مشترياتها ورصيدها، ويظهر تنبيه إذا توقفت عن الطلب. بالمندوب: يطّلع على فواتيرها المتأخرة ويسجّل متابعة التحصيل. الربط داخل الـ CRM فقط."
    right={sugg > 0 ? <button type="button" onClick={() => void auto()} className={ACCENT_SM}><Icon name="sparkle" size={15} />اربط أو صحّح {sugg} تلقائيًا</button> : null}>
    <div className="mb-3 flex flex-wrap items-center gap-2"><div className="es-tabs"><button type="button" aria-pressed={!all} onClick={() => setAll(false)} className="es-tabpill">عليهم مستحقات ({d.clients.filter(c => c.unpaid > 0).length})</button><button type="button" aria-pressed={all} onClick={() => setAll(true)} className="es-tabpill">كل العملاء ({d.clients.length})</button></div>{noClinic > 0 && <Pill tone="warn">{noClinic} عميل غير مربوطين بعيادة</Pill>}</div>
    {unlinked.length > 0 && <Note tone="warn" className="mb-3">{unlinked.length} عميل عليهم {sar(unlinked.reduce((s, c) => s + c.unpaid, 0))} غير مربوطين بمندوب، فلا أحد يتابع تحصيلهم</Note>}
    <div className="-mx-5 overflow-x-auto px-5 sm:-mx-6 sm:px-6"><table className="w-full min-w-[760px] text-[13px] text-[var(--ink)]">
      <thead><tr className="border-b border-[var(--border)]"><th className={`${TH} text-right`}>العميل</th><th className={TH}>المتبقي</th><th className={TH}>أقدم تأخير</th><th className={TH}>المندوب</th><th className={TH}>العيادة</th><th className={`${TH} text-right`}>آخر متابعة</th></tr></thead>
      <tbody className="divide-y divide-[var(--border)]">{d.clients.filter(c => all || c.unpaid > 0).map(c => <tr key={c.client_id} className="transition-colors hover:bg-[var(--surface-2)]">
        <td className={`${TD} max-w-64`}><div className="truncate font-medium" dir="auto">{c.name}</div>{c.better && <button type="button" onClick={() => void set(c, c.rep_id || c.better!.rep_id, c.better!.clinic_id)} className={`mt-0.5 block text-right text-[11.5px] font-medium ${INK.warn} hover:underline`}>العيادة المربوطة لا تضم أطباء، والأنسب {c.better.clinic_name} ({c.better.docs} طبيب). اضغط للتصحيح</button>}{!c.linked && c.suggestion && <button type="button" onClick={() => void set(c, c.suggestion!.rep_id, c.suggestion!.clinic_id)} className="mt-0.5 text-right text-[11.5px] font-medium text-[var(--accent-text)] hover:underline">اقتراح: {c.suggestion.clinic_name}{c.suggestion.docs ? ` (${c.suggestion.docs} طبيب)` : " (لا تضم أطباء)"}{c.suggestion.rep_name ? ` · ${c.suggestion.rep_name}` : ""}. اضغط للتأكيد</button>}</td>
        <td className={`${TD} text-center tabular-nums`}><b className="font-medium">{sar(c.unpaid)}</b>{c.overdue > 0 && <div className={`text-[11px] font-medium ${INK.bad}`}>متأخر {sar(c.overdue)}</div>}</td>
        <td className={`${TD} text-center`}>{c.unpaid <= 0 ? <span className="text-[var(--muted)]">—</span> : c.oldest && c.oldest > 0 ? <span className={c.oldest > 60 ? `font-medium ${INK.bad}` : INK.warn}>{c.oldest} يوم</span> : "في الموعد"}</td>
        <td className={`${TD} text-center`}><select value={c.rep_id || ""} aria-label={`مندوب ${c.name}`} onChange={e => void set(c, e.target.value || null, c.clinic_id)} className={`${FIELD_SM} ${c.rep_id ? "" : "!text-[var(--warn)]"}`}><option value="">اختر مندوبًا</option>{d.reps.map(r => <option key={r.id} value={r.id}>{r.name}</option>)}</select></td>
        <td className={`${TD} text-center`}><select value={c.clinic_id || ""} aria-label={`عيادة ${c.name}`} onChange={e => void set(c, c.rep_id, e.target.value || null)} className={`${FIELD_SM} max-w-44`}><option value="">—</option>{d.clinics.map(k => <option key={k.id} value={k.id}>{k.name}{k.docs ? ` · ${k.docs} طبيب` : " · بدون أطباء"}</option>)}</select></td>
        <td className={`${TD} text-[12px]`}>{c.last_followup ? <div><b className="font-medium">{RL[c.last_followup.result]}</b>{c.last_followup.promise_date && <span className="text-[var(--muted)]"> · موعد {c.last_followup.promise_date}</span>}<div className="text-[11px] text-[var(--muted)]">{c.last_followup.rep_name}{c.last_followup.note ? ` · ${c.last_followup.note.slice(0, 40)}` : ""}</div></div> : <span className="text-[var(--muted)]">لا يوجد بعد</span>}</td>
      </tr>)}</tbody></table></div>
  </Card>;
}
