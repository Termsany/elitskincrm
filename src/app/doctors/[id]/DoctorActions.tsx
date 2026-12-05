"use client";
import { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useToast } from "@/components/Toast";
import { FollowupRow } from "@/components/FollowupRow";
import type { OpenFollowup } from "@/lib/followups";
import { addDays, DAY_AR, planDays, weekday } from "@/lib/plan-week-core";
import { Icon } from "@/components/Icon";
import { FIELD } from "@/components/ui";

const FAV = "elite_doctor_favorites";
const dm = (d: string) => `${Number(d.slice(8, 10))}/${Number(d.slice(5, 7))}`;
type Props = { doctorId: string; name: string; phone: string; clinic: string; city: string; productId: string | null; inPlan: string | null; paused: boolean; followups: OpenFollowup[]; today: string; active: boolean };

/** The rep's actions on a doctor: visit (with the right product), add to plan, follow-ups, pause, favorite, call, map. */
export default function DoctorActions(p: Props) {
  const toast = useToast(); const router = useRouter();
  const [panel, setPanel] = useState<"" | "plan" | "follow">("");
  const [fav, setFav] = useState(false); const [busy, setBusy] = useState(false);
  const [title, setTitle] = useState(""); const [due, setDue] = useState(addDays(p.today, 7));
  useEffect(() => { try { setFav((JSON.parse(localStorage.getItem(FAV) || "[]") as string[]).includes(p.doctorId)); } catch { /* */ } }, [p.doctorId]);

  function toggleFav() {
    try { const l = JSON.parse(localStorage.getItem(FAV) || "[]") as string[]; const n = l.includes(p.doctorId) ? l.filter(x => x !== p.doctorId) : [...l, p.doctorId]; localStorage.setItem(FAV, JSON.stringify(n)); setFav(n.includes(p.doctorId)); } catch { /* */ }
  }
  async function plan(date: string) {
    setBusy(true); const r = await fetch("/api/agenda/plan-items", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ date, doctorId: p.doctorId, productId: p.productId || undefined }) });
    const j = await r.json().catch(() => null); setBusy(false); setPanel("");
    if (r.status === 202) toast("أُرسل طلب إلى المدير للموافقة عليه", "info"); else if (r.ok) toast(`أُضيف إلى خطة ${DAY_AR[weekday(date)]}`, "success"); else { toast(j?.error || "تعذر", "error"); return; }
    router.refresh();
  }
  async function pause() {
    setBusy(true); const r = await fetch("/api/doctors/pauses", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ doctorIds: [p.doctorId], paused: !p.paused }) });
    const j = await r.json().catch(() => null); setBusy(false);
    if (!r.ok) { toast(j?.error || "تعذر", "error"); return; }
    toast(p.paused ? "عاد إلى المتابعة" : "أُوقف هذا الشهر", "success"); router.refresh();
  }
  async function addFollow() {
    if (!title.trim()) { toast("اكتب المطلوب", "error"); return; }
    setBusy(true); const r = await fetch("/api/followups", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ doctor_id: p.doctorId, title: title.trim(), due_at: due, product_id: p.productId || undefined }) });
    const j = await r.json().catch(() => null); setBusy(false);
    if (!r.ok) { toast(j?.error || "تعذر", "error"); return; }
    toast("أُضيفت المتابعة", "success"); setTitle(""); setPanel(""); router.refresh();
  }
  const btn = "es-btn-soft !min-h-11 !rounded-xl !px-3 !text-sm";
  const tel = p.phone.replace(/[^+\d]/g, "");
  const map = `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent([p.clinic, p.city].filter(Boolean).join(" "))}`;

  return <div className="space-y-3">
    <div className="grid grid-cols-2 gap-2 sm:grid-cols-4 lg:grid-cols-7">
      {p.active && <Link href={`/visits/new?doctorId=${p.doctorId}${p.productId ? `&productId=${p.productId}` : ""}`} className="es-btn-accent col-span-2 !min-h-11 !rounded-xl !px-4 !text-sm sm:col-span-1">تسجيل زيارة</Link>}
      <button type="button" onClick={() => setPanel(panel === "plan" ? "" : "plan")} className={btn}><Icon name={p.inPlan ? "check" : "plans"} size={16} />{p.inPlan ? `خطة ${dm(p.inPlan)}` : "للخطة"}</button>
      <button type="button" onClick={() => setPanel(panel === "follow" ? "" : "follow")} className={btn}><Icon name="repeat" size={16} />متابعة</button>
      {tel && <a href={`tel:${tel}`} className={btn}><Icon name="phone" size={16} />اتصال</a>}
      {(p.clinic || p.city) && <a href={map} target="_blank" rel="noreferrer" className={btn}><Icon name="map" size={16} />الخريطة</a>}
      <button type="button" disabled={busy} onClick={() => void pause()} className={btn}><Icon name="pause" size={16} />{p.paused ? "إعادة تفعيل" : "إيقاف هذا الشهر"}</button>
      <button type="button" onClick={toggleFav} className={`${btn} ${fav ? "!text-[var(--warn)]" : ""}`} aria-pressed={fav}><Icon name="star" size={16} />مفضّل</button>
    </div>
    {panel === "plan" && <div className="es-pop flex flex-wrap gap-1.5 rounded-2xl bg-[var(--accent-soft)] p-2.5">
      {planDays(p.today).map(d => <button key={d} type="button" disabled={busy} onClick={() => void plan(d)} className="rounded-xl bg-[var(--surface)] px-3 py-2 text-xs font-semibold text-[var(--ink)]">{d === p.today ? "اليوم" : d === addDays(p.today, 1) ? "غدًا" : DAY_AR[weekday(d)]} <span className="font-normal text-[var(--muted)]">{dm(d)}</span></button>)}
    </div>}
    {panel === "follow" && <div className="es-pop space-y-2 rounded-2xl bg-[var(--accent-soft)] p-3">
      <input value={title} onChange={e => setTitle(e.target.value)} placeholder="المطلوب (مثلًا: العودة بالسعر الجديد)" className={`${FIELD} !bg-[var(--surface)]`} dir="auto" />
      <div className="flex flex-wrap items-center gap-1.5">{[[1, "غدًا"], [7, "أسبوع"], [14, "أسبوعين"], [30, "شهر"]].map(([n, l]) => { const d = addDays(p.today, n as number); return <button key={n} type="button" onClick={() => setDue(d)} className={`rounded-xl px-3 py-2 text-xs font-semibold ${due === d ? "bg-[var(--accent)] text-[var(--accent-ink)]" : "bg-[var(--surface)] text-[var(--ink)]"}`}>{l}</button>; })}
        <input type="date" value={due} min={p.today} onChange={e => e.target.value && setDue(e.target.value)} className="h-9 rounded-xl bg-[var(--surface)] px-2 text-xs text-[var(--ink)]" aria-label="التاريخ" />
        <button type="button" disabled={busy} onClick={() => void addFollow()} className="es-btn-accent mr-auto !min-h-9 !rounded-xl !px-4 !text-xs">حفظ</button></div>
    </div>}
    {p.followups.length > 0 && <ul className="space-y-2">{p.followups.map(f => <FollowupRow key={f.source + f.id} f={f} today={p.today} onChanged={() => router.refresh()} />)}</ul>}
  </div>;
}
