import Link from "next/link";
import type { Account } from "@/lib/clinic-account";

const sar = (n: number | null | undefined) => n === null || n === undefined ? "—" : `${Math.round(n).toLocaleString("en-US")} ر.س`;
const day = (d: string | null) => d ? new Intl.DateTimeFormat("ar-EG-u-nu-latn", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" }).format(new Date(`${d}T00:00:00Z`)) : "—";
const STATUS: Record<string, [string, string]> = {
  stopped: ["توقفت عن الطلب", "bg-red-50 text-red-700 ring-red-200"], declining: ["مشترياتها تتراجع", "bg-amber-50 text-amber-800 ring-amber-200"],
  ok: ["منتظمة", "bg-emerald-50 text-emerald-700 ring-emerald-200"], none: ["لم تطلب بعد", "bg-slate-100 text-slate-600 ring-slate-200"],
};

function Stat({ label, value, sub, tone }: { label: string; value: string; sub?: string; tone?: "bad" | "good" }) {
  return <div className="rounded-xl bg-[var(--bg)] p-3"><div className="text-[11px] text-[var(--muted)]">{label}</div>
    <div className={`mt-0.5 text-base font-extrabold ${tone === "bad" ? "text-red-700" : tone === "good" ? "text-emerald-700" : "text-[var(--navy)]"}`}>{value}</div>{sub && <div className="text-[10.5px] text-[var(--muted)]">{sub}</div>}</div>;
}

/** Clinic account from Daftra on the doctor page: balance first (so the rep asks before selling), then the buying pattern. */
export default function ClinicAccountCard({ clinic, account, isAdmin }: { clinic: { id: string; name: string } | null; account: (Account & { customers: string[]; branches?: string[] }) | null; isAdmin: boolean }) {
  if (!account) return isAdmin ? <section className="mx-auto mt-5 max-w-6xl rounded-2xl border border-dashed border-[var(--border-strong)] bg-white p-4 text-sm text-[var(--muted)]" dir="rtl">
    {clinic ? <>عيادة «{clinic.name}» غير مربوطة بعميل في دفترة، لذا لا تظهر هنا مشترياتها ولا رصيدها. </> : <>هذا الطبيب غير مربوط بعيادة. </>}
    <Link href="/sales?tab=settings" className="font-bold text-[var(--sky-deep)] hover:underline">اربطها كفرع لعميلها من صفحة دفترة ‹</Link></section> : null;
  const a = account, o = a.orders, s = a.sales, [sl, sc] = STATUS[a.status];
  return <section className="mx-auto mt-5 max-w-6xl space-y-3 rounded-2xl border border-[var(--border)] bg-white p-4 sm:p-5" dir="rtl" aria-labelledby="clinic-acc">
    <div className="flex flex-wrap items-center gap-2">
      <h2 id="clinic-acc" className="text-lg font-extrabold text-[var(--navy)]">{isAdmin ? "مشتريات العيادة" : "مشتريات العيادة من منتجاتك"}{clinic ? ` · ${clinic.name}` : ""}</h2>
      <span className={`rounded-full px-2.5 py-0.5 text-[11px] font-bold ring-1 ${sc}`}>{sl}</span>
      <span className="mr-auto text-[11px] text-[var(--muted)]">من دفترة · {a.customers.join("، ")}</span>
    </div>
    {a.branches && a.branches.length > 0 && <div className="rounded-xl bg-[var(--sky-light)] px-3 py-2 text-[12px] text-[var(--navy)]">🏢 هذا الحساب مشترك مع {a.branches.length} {a.branches.length === 1 ? "فرع آخر" : "فروع أخرى"}: <b>{a.branches.join("، ")}</b> — {isAdmin ? "المشتريات والرصيد" : "المشتريات"} للعميل بالكامل وليس لهذا الفرع فقط.</div>}


    {a.status === "stopped" && <div className="rounded-xl bg-amber-50 p-3 text-[13px] leading-6 text-amber-900 ring-1 ring-amber-200">آخر طلب كان قبل <b>{o.days_since} يوم</b>{o.usual_gap ? ` وعادةً تطلب كل ${o.usual_gap} يوم` : ""}. اسأل: هل نفد المخزون لديهم؟ هل يوجد منافس؟ هل توجد مشكلة في منتج أو سعر؟</div>}
    {a.status === "declining" && <div className="rounded-xl bg-amber-50 p-3 text-[13px] leading-6 text-amber-900 ring-1 ring-amber-200">مشترياتها في آخر 3 أشهر <b>{sar(s.last90)}</b> مقابل {sar(s.prev90)} في الأشهر الثلاثة السابقة ({s.change}%). تعرّف على السبب قبل المتابعة.</div>}

    <div className="grid grid-cols-2 gap-2 lg:grid-cols-4">
      <Stat label="آخر طلب" value={day(o.last)} sub={o.days_since !== null ? `منذ ${o.days_since} يوم` : undefined} tone={a.status === "stopped" ? "bad" : undefined} />
      <Stat label="تطلب كل" value={o.usual_gap ? `${o.usual_gap} يوم` : "—"} sub={o.next_expected ? `الطلب التالي المتوقع ${day(o.next_expected)}` : `${o.count} طلب`} />
      <Stat label="آخر 3 أشهر" value={sar(s.last90)} sub={s.change !== null ? `${s.change > 0 ? "+" : ""}${s.change}% عن الفترة السابقة` : undefined} tone={s.change !== null ? (s.change < -30 ? "bad" : s.change > 0 ? "good" : undefined) : undefined} />
      <Stat label="متوسط الشهر" value={sar(s.monthly_avg)} sub="آخر 12 شهر، قبل الضريبة" />
    </div>

    {a.products.length > 0 && <div><h3 className="mb-1.5 text-sm font-extrabold text-[var(--navy)]">ماذا تشتري (آخر 12 شهرًا)</h3>
      <div className="-mx-4 overflow-x-auto px-4"><table className="w-full min-w-[480px] text-sm">
        <thead className="bg-[var(--bg)] text-xs text-[var(--muted)]"><tr><th className="p-2 text-right">المنتج</th><th className="p-2">الكمية</th><th className="p-2">عدد الطلبات</th><th className="p-2">آخر مرة</th><th className="p-2">القيمة</th></tr></thead>
        <tbody className="divide-y divide-[var(--border)]">{a.products.map(p => <tr key={p.item}><td className="max-w-56 truncate p-2 font-bold" dir="auto">{p.item}</td><td className="p-2 text-center">{p.qty.toLocaleString("en-US")}</td><td className="p-2 text-center">{p.orders}</td><td className="p-2 text-center text-xs">{day(p.last)}</td><td className="p-2 text-center">{sar(p.net)}</td></tr>)}</tbody>
      </table></div></div>}

  </section>;
}
