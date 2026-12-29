"use client";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { api } from "@/lib/api";
import { sar } from "@/lib/fmt";
import { useToast } from "@/components/Toast";
import Sheet from "@/components/Sheet";
import type { MovePreview } from "@/lib/house";

const Line = ({ k, v }: { k: string; v: React.ReactNode }) => <li className="flex items-baseline justify-between gap-3 py-2.5 text-[14px]"><span className="text-[var(--ink-soft)]">{k}</span><b className="text-left font-semibold tabular-nums text-[var(--ink)]">{v}</b></li>;

/** Owner only: moves a rep's sales and products to the eliteSkin line and stops his account, after showing what will move; the move can be put back (lib/house). */
export default function HouseMove({ repId, name, moved }: { repId: string; name: string; moved: boolean }) {
  const router = useRouter(), toast = useToast();
  const [busy, setBusy] = useState(false), [p, setP] = useState<MovePreview | null>(null), [undo, setUndo] = useState(false), [error, setError] = useState("");
  const url = `/api/admin/reps/${repId}/house`;
  async function preview() {
    setBusy(true); setError("");
    const r = await api<MovePreview>(url); setBusy(false);
    if (r.ok) setP(r.data); else setError(r.error);
  }
  async function send(action: "move" | "undo") {
    setBusy(true); setError("");
    const r = await api<{ kept?: number }>(url, { method: "POST", body: { action } }); setBusy(false);
    if (!r.ok) { setError(r.error); return; }
    toast(action === "move" ? `نُقلت مبيعات ${name} إلى eliteSkin وأُوقف الحساب` : `عادت مبيعات ${name} إليه${r.data.kept ? "، وبقيت المنتجات التي أُسندت لمندوب آخر معه" : ""}`, "success");
    setP(null); setUndo(false); router.refresh();
  }
  const fail = error && <p role="alert" className="mt-3 text-[13px] text-[var(--danger)]">{error}</p>;
  return <section className="es-card es-card-in" style={{ animationDelay: "150ms" }}>
    <h2 className="es-card-title">نقل المبيعات إلى eliteSkin</h2>
    <p className="es-card-sub mt-1">{moved ? "مبيعاته القديمة والجديدة تظهر الآن باسم eliteSkin، وحسابه موقوف. زياراته وسجلاته محفوظة باسمه."
      : "تظهر كل مبيعاته القديمة والجديدة باسم eliteSkin، وتنتقل إليها منتجاته وأهدافها، ويُوقف حسابه. زياراته وسجلاته تبقى باسمه."}</p>
    <button type="button" className="es-btn-soft mt-4" disabled={busy} onClick={() => { setError(""); if (moved) setUndo(true); else void preview(); }}>
      {moved ? "التراجع عن النقل" : busy && !p ? "جارٍ الحساب…" : "نقل مبيعاته وإيقاف الحساب"}</button>
    {!p && !undo && fail}
    {p && <Sheet title={`نقل مبيعات ${p.name} إلى ${p.house}؟`} onClose={() => setP(null)} footer={<>
      <button type="button" className="es-btn-accent flex-1" disabled={busy} onClick={() => void send("move")}>{busy ? "جارٍ النقل…" : p.active ? "نقل وإيقاف الحساب" : "نقل المبيعات"}</button>
      <button type="button" className="es-btn-soft" disabled={busy} onClick={() => setP(null)}>إلغاء</button></>}>
      <ul className="divide-y divide-[var(--border)]">
        <Line k="كل المبيعات التي ستنتقل" v={sar(p.total)} />
        <Line k="منها هذا الشهر" v={sar(p.month)} />
        {p.since && <Line k="أول شهر له مبيعات" v={<span dir="ltr">{p.since}</span>} />}
        <Line k="المنتجات" v={p.products.length ? <span dir="auto">{p.products.join("، ")}</span> : "لا منتجات"} />
        <Line k="إجمالي مبيعات الشركة بعد النقل" v={`${sar(p.company)} (لا يتغير)`} />
      </ul>
      <p className="mt-3 rounded-2xl bg-[var(--surface-2)] p-3 text-[13px] leading-6 text-[var(--ink-soft)]">{p.active ? "لن يستطيع الدخول بعد النقل. " : ""}لا يتغير شيء في دفترة ولا يُحذف أي سجل، ويمكنك التراجع من هذا المكان. الشهور المقفلة تبقى تقاريرها كما اعتمدتها.</p>
      {fail}
    </Sheet>}
    {undo && <Sheet title={`إعادة مبيعات ${name} إليه؟`} onClose={() => setUndo(false)} footer={<>
      <button type="button" className="es-btn-accent flex-1" disabled={busy} onClick={() => void send("undo")}>{busy ? "جارٍ التنفيذ…" : "تأكيد التراجع"}</button>
      <button type="button" className="es-btn-soft" disabled={busy} onClick={() => setUndo(false)}>إلغاء</button></>}>
      <p className="text-[14px] leading-7 text-[var(--ink-soft)]">تعود مبيعاته ومنتجاته باسمه، ويُفتح حسابه إن كان مفتوحًا قبل النقل. المنتج الذي أسندته لمندوب آخر بعد النقل يبقى معه، ومبيعات الشهور التي انتهت أثناء النقل من منتجاته تبقى لـ eliteSkin.</p>
      {fail}
    </Sheet>}
  </section>;
}
