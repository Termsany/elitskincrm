"use client";
import { useEffect, useState } from "react";
import { useToast } from "@/components/Toast";
import { BAND, REACT, Ring, fd, secs, L } from "./viz";
import { Icon } from "@/components/Icon";
import { AREA, Pill, TONE } from "@/components/ui";
import type { EVisit } from "@/lib/visit-intel";
import { FOLLOW_UP_LABEL, followUpState } from "@/lib/followup-state";

// The shape GET /api/admin/visits/v/[id] returns (lib/visit-intel visitDetail), after JSON: timestamps arrive as strings.
type Item = { kind: string; quantity: number; approval_status: string | null; sample_purpose: string | null; product_name: string };
type View = { product_name: string | null; page: number; seconds: number; reaction: string };
type Followup = { title: string; note: string | null; due_at: string; status: string; completed_at: string | null };
type Previous = { id: string; visited_at: string; rep_name: string; notes: string; products: string };
type Attachment = { id: string; file_name: string; mime_type: string | null; size_bytes: number };
type DayVisit = { id: string; hm: string; doctor_name: string; clinic_name: string; score: number | null; band: EVisit["band"]; red: boolean };
type Detail = { visit: EVisit; items: Item[]; views: View[]; followups: Followup[]; followDone: boolean | null; previous: Previous[]; attachments: Attachment[];
  plan: { id: string; status: string; period: string } | null; review: { rating: number; comment: string | null; updated_at: string; reviewer: string } | null; day: DayVisit[] };
const Section = ({ title, icon, children, right }: { title: string; icon: string; children: React.ReactNode; right?: React.ReactNode }) =>
  <section className="rounded-[20px] bg-[var(--surface-2)] p-3.5"><div className="mb-2.5 flex items-center justify-between gap-2"><h3 className="flex items-center gap-2 text-sm font-semibold text-[var(--ink)]"><Icon name={icon} size={16} className="text-[var(--ink-soft)]" />{title}</h3>{right}</div>{children}</section>;
const FOLLOW_TONE = { done: "ok", missed: "bad", open: "mute" } as const;
const chip = "rounded-full bg-[color-mix(in_oklab,var(--surface)_60%,transparent)] px-2.5 py-1 text-[11.5px] text-[var(--ink-soft)]";

export default function VisitPanel({ id, canDelete = false, onClose, onOpen, onChanged }: { id: string; canDelete?: boolean; onClose: () => void; onOpen: (id: string) => void; onChanged?: () => void }) {
  const toast = useToast();
  const [d, setD] = useState<Detail | null>(null); const [err, setErr] = useState("");
  const [rating, setRating] = useState(0); const [hover, setHover] = useState(0); const [comment, setComment] = useState(""); const [saving, setSaving] = useState(false);
  const [confirmDel, setConfirmDel] = useState(false), [deleting, setDeleting] = useState(false), [delErr, setDelErr] = useState("");
  const load = async () => {
    setErr("");
    const r = await fetch(`/api/admin/visits/v/${id}`, { cache: "no-store" }); const j = await r.json().catch(() => null);
    if (!r.ok || !j?.visit) { setErr(j?.error || "تعذر تحميل الزيارة"); return; }
    setD(j); setRating(j.review?.rating || 0); setComment(j.review?.comment || "");
  };
  useEffect(() => { setD(null); setConfirmDel(false); setDelErr(""); void load(); }, [id]); // eslint-disable-line react-hooks/exhaustive-deps
  if (err) return <div className={`rounded-[24px] p-6 text-center text-sm ${TONE.bad}`}>{err}</div>;
  if (!d) return <div className="space-y-3 rounded-[24px] bg-[var(--surface)] p-3">{[0, 1, 2, 3].map(i => <div key={i} className="es-shimmer h-24 rounded-[20px]" />)}</div>;
  const v = d.visit; const band = v.band ? BAND[v.band] : null;
  const red = v.flags.filter((f) => f.tone === "red"), amber = v.flags.filter((f) => f.tone === "amber");
  const maps = v.lat !== null ? `https://www.google.com/maps?q=${v.lat},${v.lng}` : null;
  const saveReview = async () => {
    if (!rating) { toast("اختر عدد النجوم", "error"); return; }
    setSaving(true);
    try {
      const r = await fetch(`/api/admin/visits/v/${id}/review`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ rating, comment }) });
      if (!r.ok) { const j = await r.json().catch(() => null); toast(j?.error || "فشل", "error"); return; }
      toast("أُرسل التقييم إلى المندوب", "success"); await load(); onChanged?.();
    } finally { setSaving(false); }
  };
  const pin = async (on: boolean) => {
    const r = await fetch(`/api/admin/visits/v/${id}/pin`, { method: on ? "POST" : "DELETE" });
    if (!r.ok) { const j = await r.json().catch(() => null); toast(j?.error || "فشل", "error"); return; }
    toast(on ? "ثُبّت موقع العيادة — تُقاس عليه الزيارات القادمة" : "أُلغي التثبيت", "success"); await load(); onChanged?.();
  };
  const remove = async () => {
    setDeleting(true); setDelErr("");
    try {
      const r = await fetch(`/api/visits/${id}`, { method: "DELETE" }); const j = await r.json().catch(() => null);
      if (!r.ok) { setDelErr(r.status === 403 ? "حذف الزيارات للمالك فقط" : r.status === 404 ? "الزيارة غير موجودة؛ ربما حُذفت من قبل" : j?.error || "تعذر حذف الزيارة"); return; }
      toast("حُذفت الزيارة", "success"); onChanged?.(); onClose();
    } catch { setDelErr("تعذر الاتصال بالخادم؛ حاول مرة أخرى"); } finally { setDeleting(false); }
  };
  const parts: Array<[string, number, number]> = [["الموقع", v.parts.location, 25], ["المحتوى", v.parts.content, 45], ["النتيجة", v.parts.outcome, 15], ["الخطة", v.parts.plan, 15]];
  const pageSec = d.views.reduce((a: Record<string, number>, x) => { a[x.product_name || "—"] = (a[x.product_name || "—"] || 0) + x.seconds; return a; }, {});
  // the Riyadh business day decides «فائتة», never the UTC day (three hours behind after midnight)
  const follow = followUpState(String(v.follow_up_at || ""), d.followDone);
  return <div className="space-y-2.5 rounded-[24px] bg-[var(--surface)] p-3">
    <div className="es-hero overflow-hidden rounded-[20px] p-4">
      <div className="flex items-start gap-3">
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2"><h2 className="truncate text-lg font-semibold text-[var(--ink)]" dir="auto">{v.doctor_name}</h2>{v.classification && <span className="rounded-md bg-[var(--surface)] px-1.5 text-xs font-semibold text-[var(--ink-soft)]">{v.classification}</span>}</div>
          <div className="truncate text-xs text-[var(--ink-soft)]" dir="auto">{v.clinic_name}{v.city ? ` · ${v.city}` : ""}{v.specialty ? ` · ${v.specialty}` : ""}</div>
          <div className="mt-2 flex flex-wrap gap-1.5"><span className={chip}>{v.rep_name}</span><span className={chip}>{fd(v.day, { weekday: "long", day: "numeric", month: "short" })} · {v.hm}</span>{v.status === "cancelled" && <Pill tone="bad">ملغاة</Pill>}</div>
        </div>
        <div className="rounded-2xl bg-[color-mix(in_oklab,var(--surface)_60%,transparent)] p-1.5"><Ring value={v.score} band={v.band} size={64} stroke={6} label={band?.label} /></div>
        <button type="button" onClick={onClose} className="es-iconbtn es-iconbtn-sm" aria-label="إغلاق"><Icon name="x" size={16} /></button>
      </div>
      {v.score !== null && <div className="mt-3 grid grid-cols-4 gap-1.5">{parts.map(([n, s, m]) => <div key={n} className="rounded-xl bg-[color-mix(in_oklab,var(--surface)_60%,transparent)] p-1.5 text-center"><div className="text-[10.5px] text-[var(--muted)]">{n}</div><div className="text-sm font-medium tabular-nums text-[var(--ink)]">{s}<span className="text-[10px] font-normal text-[var(--muted)]">/{m}</span></div><div className="es-track mx-1 mt-1 !h-1"><i style={{ width: `${s / m * 100}%` }} /></div></div>)}</div>}
    </div>

    {(red.length > 0 || amber.length > 0) && <div className="space-y-1.5">{red.map((f) => <div key={f.code} className={`flex items-start gap-2 rounded-2xl p-3 text-sm font-medium ${TONE.bad}`}><Icon name="flag" size={16} className="mt-0.5 shrink-0" /><span>{f.label}</span></div>)}
      {amber.length > 0 && <div className="flex flex-wrap gap-1.5">{amber.map((f) => <Pill key={f.code} tone="warn"><Icon name="warn" size={12} />{f.label}</Pill>)}</div>}</div>}

    <Section title="الخطة" icon="plans">{v.planned ? <div className="flex flex-wrap items-center gap-2 text-sm"><Pill tone="ok"><Icon name="check" size={12} />من ضمن الخطة</Pill>{d.plan && <a href={`/plans?planId=${d.plan.id}`} className="text-xs font-medium text-[var(--accent-text)] hover:underline">افتح الخطة</a>}</div> : <Pill>زيارة خارج الخطة</Pill>}</Section>

    <Section title="المنتجات وردود الفعل" icon="products" right={v.detail_sec ? <span className="text-[11.5px] text-[var(--muted)]">عرض {secs(v.detail_sec)}</span> : null}>
      {v.presented.length ? <div className="flex flex-wrap gap-1.5">{v.presented.map((p) => { const r = REACT[p.reaction]; return <span key={p.product_id} className={`rounded-xl px-2.5 py-1.5 text-xs font-medium ${TONE[r?.tone || "mute"]}`}><span dir="auto">{p.name}</span>{r ? ` · ${r.label}` : ""}{pageSec[p.name] ? <span className="font-normal opacity-75"> · {secs(pageSec[p.name])}</span> : null}</span>; })}</div> : <div className="text-xs text-[var(--muted)]">لم تُسجّل منتجات</div>}
      {d.views.length > 0 && <div className="mt-3 space-y-1.5"><div className="text-[11.5px] font-medium text-[var(--muted)]">وقت كل صفحة في البروشور</div>{(() => { const max = Math.max(...d.views.map((x) => x.seconds), 1); return d.views.slice(0, 12).map((x, i) => <div key={i} className="flex items-center gap-2 text-[11px] text-[var(--ink-soft)]"><span className="w-24 truncate">{x.product_name} · ص{x.page}</span><div className="es-track flex-1"><i style={{ width: `${x.seconds / max * 100}%` }} /></div><span className="w-10 text-left tabular-nums">{secs(x.seconds)}</span></div>); })()}</div>}
    </Section>

    {(d.items.length > 0 || v.follow_up_at || d.followups.length > 0) && <Section title="النتيجة" icon="sparkle">
      {d.items.length > 0 && <div className="space-y-1">{d.items.map((x, i) => <div key={i} className="flex items-center justify-between gap-2 rounded-xl bg-[var(--surface)] px-3 py-2 text-xs text-[var(--ink-soft)]"><span><b className="font-medium text-[var(--ink)]">{x.kind === "sample" ? "عينة" : "طلب"}</b> · {x.product_name} × {x.quantity}</span><Pill tone={x.approval_status === "approved" ? "ok" : x.approval_status === "rejected" ? "bad" : "warn"}>{x.approval_status === "approved" ? "معتمد" : x.approval_status === "rejected" ? "مرفوض" : "قيد الانتظار"}</Pill></div>)}</div>}
      {v.follow_up_at && <div className="mt-2 flex items-center justify-between gap-2 rounded-xl bg-[var(--surface)] px-3 py-2 text-xs text-[var(--ink-soft)]"><span className="flex items-start gap-1.5"><Icon name="repeat" size={13} className="mt-0.5 shrink-0" /><span>متابعة يوم <b className="font-medium text-[var(--ink)]">{fd(v.follow_up_at)}</b>{v.follow_up_note ? ` — ${v.follow_up_note}` : ""}</span></span><Pill tone={FOLLOW_TONE[follow]}>{FOLLOW_UP_LABEL[follow]}</Pill></div>}
      {d.followups.map((x, i) => <div key={i} className="mt-1.5 rounded-xl bg-[var(--surface)] px-3 py-2 text-xs text-[var(--ink-soft)]">{x.title || x.note} · {x.due_at ? fd(x.due_at) : ""} <span className="text-[var(--muted)]">({x.completed_at ? "تمت" : x.status})</span></div>)}
    </Section>}

    <Section title="ملاحظات المندوب" icon="pen">{v.notes?.trim() ? <p className="whitespace-pre-wrap text-sm leading-6 text-[var(--ink)]" dir="auto">{v.notes}</p> : <div className="text-xs text-[var(--muted)]">لا توجد ملاحظات</div>}</Section>

    <Section title="الموقع" icon="map" right={maps ? <a href={maps} target="_blank" rel="noreferrer" className="text-[11.5px] font-medium text-[var(--accent-text)] hover:underline">افتح على الخريطة</a> : null}>
      {v.lat === null ? <div className="text-xs text-[var(--muted)]">سُجّلت الزيارة بدون موقع</div> : <div className="space-y-2 text-xs">
        <div className="grid grid-cols-2 gap-2"><div className="rounded-xl bg-[var(--surface)] p-2.5"><div className="text-[var(--muted)]">دقة GPS</div><b className={`font-medium tabular-nums ${(v.accuracy_m ?? 0) > 100 ? "text-[var(--warn)]" : "text-[var(--ink)]"}`}>{v.accuracy_m !== null ? `${Math.round(v.accuracy_m)} م` : "—"}</b></div>
          <div className="rounded-xl bg-[var(--surface)] p-2.5"><div className="text-[var(--muted)]">البعد عن العيادة</div><b className={`font-medium tabular-nums ${(v.distance_m ?? 0) > 300 ? "text-[var(--danger)]" : v.distance_m !== null ? "text-[var(--accent-text)]" : "text-[var(--ink)]"}`}>{v.distance_m === null ? "الموقع غير معروف بعد" : v.distance_m >= 1000 ? `${(v.distance_m / 1000).toFixed(1)} كم` : `${v.distance_m} م`}</b></div></div>
        <div className="text-[11.5px] text-[var(--muted)]">{v.clinic_loc ? (v.clinic_loc.source === "manual" ? "موقع العيادة مثبّت من المدير" : `موقع العيادة مستنتج من ${v.clinic_loc.n} زيارات موثوقة`) : "يُستنتج موقع العيادة من زيارتين موثوقتين، ويمكنك تثبيته من زيارة موثوقة."}</div>
        <div className="flex flex-wrap gap-2">{v.clinic_loc?.source === "manual" ? <button type="button" onClick={() => void pin(false)} className="es-btn-soft !min-h-9 !rounded-xl !bg-[var(--surface)] !px-3 !text-xs">إلغاء التثبيت</button> : null}<button type="button" onClick={() => void pin(true)} className="es-btn-accent !min-h-9 !rounded-xl !px-3 !text-xs"><Icon name="map" size={14} />اعتماد هذا الموقع للعيادة</button></div>
      </div>}
    </Section>

    {d.attachments.length > 0 && <Section title={`المرفقات (${d.attachments.length})`} icon="file"><div className="grid grid-cols-2 gap-2">{d.attachments.map((a) => <a key={a.id} href={`/api/library/file/visit/${a.id}`} target="_blank" rel="noreferrer" className="flex items-center gap-2 rounded-xl bg-[var(--surface)] p-2 text-xs hover:bg-[var(--surface-3)]">{a.mime_type?.startsWith("image/") ? <img src={`/api/library/file/visit/${a.id}`} alt="" className="h-10 w-10 rounded-lg object-cover" /> : <span className={`flex h-10 w-10 items-center justify-center rounded-lg text-[10px] font-semibold ${TONE.bad}`}>PDF</span>}<span className="min-w-0 flex-1 truncate font-medium text-[var(--ink)]" dir="auto">{a.file_name}</span></a>)}</div></Section>}

    {d.previous.length > 0 && <Section title="الزيارات السابقة للطبيب" icon="visits">{d.previous.map((p) => <button key={p.id} type="button" onClick={() => onOpen(p.id)} className="mb-1.5 block w-full rounded-xl bg-[var(--surface)] px-3 py-2 text-right text-xs text-[var(--ink-soft)] hover:bg-[var(--surface-3)]"><div className="flex justify-between"><b className="font-medium text-[var(--ink)]">{new Date(p.visited_at).toLocaleDateString(L, { day: "numeric", month: "short", year: "numeric" })}</b><span className="text-[var(--muted)]">{p.rep_name}</span></div>{p.products && <div className="mt-0.5 truncate">{p.products}</div>}{p.notes && <div className="mt-0.5 line-clamp-2 text-[var(--muted)]">{p.notes}</div>}</button>)}</Section>}

    {d.day.length > 1 && <Section title={`بقية يوم ${v.rep_name}`} icon="calendar"><div className="relative space-y-1 pr-3 before:absolute before:right-[5px] before:top-2 before:bottom-2 before:w-0.5 before:bg-[var(--surface-3)]">
      {d.day.map((x) => <button key={x.id} type="button" onClick={() => x.id !== id && onOpen(x.id)} aria-current={x.id === id ? "true" : undefined} className={`relative flex w-full items-center gap-2 rounded-xl px-2 py-1.5 text-right text-xs text-[var(--ink)] ${x.id === id ? "bg-[var(--accent-soft)] font-medium" : "hover:bg-[var(--surface)]"}`}>
        <span className={`absolute -right-3 h-3 w-3 rounded-full border-2 border-[var(--surface-2)] ${x.red ? "bg-[var(--danger)]" : x.band ? BAND[x.band].bar : "bg-[var(--surface-3)]"}`} /><span className="w-10 tabular-nums">{x.hm}</span><span className="min-w-0 flex-1 truncate" dir="auto">{x.doctor_name}</span><span className="text-[10.5px] tabular-nums text-[var(--muted)]">{x.score ?? "—"}</span></button>)}
    </div></Section>}

    <Section title="تقييمك وتوجيهك للمندوب" icon="star">
      <div className="flex flex-wrap items-center gap-1" onMouseLeave={() => setHover(0)}>{[1, 2, 3, 4, 5].map(n => <button key={n} type="button" aria-label={`${n} من 5`} aria-pressed={rating === n} onMouseEnter={() => setHover(n)} onClick={() => setRating(n)} className={`text-3xl leading-none transition hover:scale-110 ${(hover || rating) >= n ? "text-[var(--warn)]" : "text-[var(--surface-3)]"}`}>★</button>)}<span className="mr-2 text-xs font-medium text-[var(--muted)]">{["", "تحتاج إلى تحسين كبير", "أقل من المتوقع", "جيدة", "ممتازة", "زيارة نموذجية"][hover || rating]}</span></div>
      <textarea value={comment} onChange={e => setComment(e.target.value)} rows={3} aria-label="توجيه للمندوب" placeholder="توجيه للمندوب — مثال: أحسنت بعرض المنتج الجديد، في المرة القادمة ركّز على العينات وحدد متابعة" className={`${AREA} mt-2`} />
      <div className="mt-2 flex flex-wrap items-center justify-between gap-2"><span className="text-[11.5px] text-[var(--muted)]">{d.review ? `آخر تقييم: ${d.review.reviewer} · ${new Date(d.review.updated_at).toLocaleDateString(L, { day: "numeric", month: "short" })}` : "يصل إلى المندوب كإشعار"}</span><button type="button" disabled={saving} onClick={() => void saveReview()} className="es-btn-accent !min-h-10 disabled:opacity-50">{saving ? "جارٍ الإرسال…" : d.review ? "تحديث التقييم" : "إرسال التقييم"}</button></div>
    </Section>

    {canDelete && <section className="rounded-[20px] bg-[var(--surface-2)] p-3.5">
      <h3 className="es-card-title">حذف الزيارة</h3>
      <p className="es-card-sub mt-1">يحذف الزيارة نهائيًا مع عيناتها ومرفقاتها. لا تُحذف زيارة فيها طلبية اعتُمدت أو رُفضت.</p>
      {!confirmDel ? <button type="button" onClick={() => { setDelErr(""); setConfirmDel(true); }} className="es-btn-soft mt-3 !bg-[var(--surface)] !text-[var(--danger)]">حذف الزيارة</button>
        : <div role="alertdialog" aria-labelledby="visit-del-q" className="mt-3 rounded-2xl bg-[var(--surface)] p-3">
          <p id="visit-del-q" className="text-sm font-semibold text-[var(--ink)]">هل تريد حذف زيارة {v.rep_name} إلى {v.doctor_name} نهائيًا؟ لا يمكن التراجع عن هذا الإجراء.</p>
          {delErr && <p role="alert" className="mt-2 text-[13px] text-[var(--danger)]">{delErr}</p>}
          <div className="mt-3 flex flex-wrap gap-2"><button type="button" disabled={deleting} onClick={() => void remove()} className="inline-flex min-h-11 items-center justify-center rounded-[14px] bg-[var(--danger)] px-4 text-sm font-semibold text-[var(--surface)] disabled:opacity-40">{deleting ? "جارٍ الحذف…" : "نعم، احذف الزيارة"}</button>
            <button type="button" disabled={deleting} onClick={() => { setConfirmDel(false); setDelErr(""); }} className="es-btn-soft">إلغاء</button></div>
        </div>}
    </section>}
  </div>;
}
