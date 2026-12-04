import { redirect } from "next/navigation";
import { getCurrentUser } from "@/lib/session";
import { riyadhToday, sar } from "@/lib/fmt";
import { aiStatus } from "@/lib/ai-provider";
import { activeReps, monthlyReport, parseReportMonth, reportAccess, type MonthlyReport } from "@/lib/monthly-report";
import ReportToolbar from "./ReportToolbar";
import AiSummary from "./AiSummary";

export const dynamic = "force-dynamic";
export const metadata = { title: "التقرير الشهري — eliteSkin" };

const n0 = (n: number | null | undefined) => n === null || n === undefined ? "—" : Math.round(n).toLocaleString("en-US");
const pc = (n: number | null | undefined) => n === null || n === undefined ? "—" : `${n}%`;
const fmtDate = (d: string) => new Intl.DateTimeFormat("ar-EG-u-nu-latn", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" }).format(new Date(`${d}T12:00:00Z`));
const tone = (p: number | null | undefined, good = 80, warn = 60) => p === null || p === undefined ? "" : p >= good ? "ok" : p >= warn ? "warn" : "bad";
const CLS: Record<string, string> = { A: "فئة A", B: "فئة B", C: "فئة C", "—": "بدون تصنيف", all: "الإجمالي" };

/** Monthly report of one rep, made to be printed / saved as PDF on A4. Admin (and sales manager): any active rep; a rep: only himself. */
export default async function MonthlyReportPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const user = await getCurrentUser();
  if (!user) redirect("/login");
  const sp = await searchParams;
  const access = reportAccess(user, sp.rep);
  if (!access.ok) redirect("/");
  const today = riyadhToday(), month = parseReportMonth(sp.month, today);
  const reps = access.self ? null : await activeReps();
  const repId = access.repId ?? reps?.[0]?.id ?? null;
  const back = access.self ? "/plans?tab=score" : "/admin/reports?view=reps";
  const [d, ai] = await Promise.all([repId ? monthlyReport(repId, month, today) : null, aiStatus().catch(() => ({ configured: false as const }))]);

  return <div dir="rtl" className="mr-wrap">
    <style>{CSS}</style>
    <ReportToolbar reps={reps} repId={repId || ""} month={month} maxMonth={today.slice(0, 7)} back={back} />
    {!d ? <div className="mr-page"><p className="mr-empty">{reps && !reps.length ? "لا يوجد مناديب نشطون" : "المندوب غير موجود أو غير نشط"}</p></div> : <Report d={d} ai={!!ai.configured} />}
  </div>;
}

function Report({ d, ai }: { d: MonthlyReport; ai: boolean }) {
  const a = d.activity, s = d.sales, sc = d.score, cov = d.coverage, all = cov[cov.length - 1];
  const r = sc?.raw;
  const partDetail: Record<string, string> = r ? {
    plan: r.planned ? `${n0(r.planDone)} من ${n0(r.planned)} زيارة مخططة` : "لا توجد خطة في هذا الشهر",
    coverage: `${n0(r.covered)} من ${n0(r.required)} زيارة مطلوبة · فئة A: ${n0(r.aCovered)} من ${n0(r.aRequired)}`,
    sales: r.expected > 0 ? `${sar(r.mtd)} من ${sar(r.expected)} المستهدف حتى تاريخه` : "لا يوجد هدف لهذا الشهر",
    quality: r.completed ? `${n0(r.productive)} من ${n0(r.completed)} زيارة بنتيجة مسجلة` : "لا توجد زيارات منفذة",
    discipline: `${n0(r.cancelled)} زيارة ملغاة · ${n0(r.idleDays)} يوم عمل دون نشاط من ${n0(r.workDays)}`,
  } : {};
  return <article className="mr-page">
    <header className="mr-head">
      <div>
        <div className="mr-kicker">التقرير الشهري للمندوب</div>
        <h1 dir="auto">{d.rep.name}</h1>
        <div className="mr-meta">
          <span><b>الشهر:</b> {d.label}{d.running ? ` (حتى ${fmtDate(d.to)})` : ""}</span>
          {d.rep.product && <span><b>المنتج:</b> {d.rep.product}</span>}
          <span><b>المنطقة:</b> {d.rep.cities.length ? d.rep.cities.join("، ") : "—"}</span>
        </div>
      </div>
      <div className="mr-brand">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src="/brand/logo-full.png" alt="eliteSkin" />
        <div>أُعدّ في {fmtDate(d.today)}</div>
      </div>
    </header>

    <section className="mr-sec">
      <h2><i>1</i>ملخص النشاط</h2>
      <div className="mr-tiles">
        <Tile label="الزيارات المنفذة" value={n0(a.visits)} sub={a.cancelled ? `${n0(a.cancelled)} زيارة ملغاة` : undefined} />
        <Tile label="أيام العمل الميداني" value={n0(a.fieldDays)} sub={`من ${n0(a.workDays)} يوم عمل`} />
        <Tile label="متوسط الزيارات اليومي" value={a.perDay === null ? "—" : a.perDay.toLocaleString("en-US")} sub="لكل يوم عمل ميداني" />
        <Tile label="الالتزام بالخطة" value={pc(a.planPct)} sub={a.planned ? `${n0(a.planDone)} من ${n0(a.planned)} زيارة` : "لا توجد خطة"} tone={tone(a.planPct)} />
        <Tile label="تغطية قائمة الأطباء" value={pc(all.pct)} sub={`${n0(all.seen)} من ${n0(all.total)} طبيب`} />
        <Tile label="أطباء جدد" value={n0(a.newDoctors)} sub="أول زيارة خلال الشهر" />
        <Tile label="العينات" value={n0(a.samples.units)} sub={`وحدة في ${n0(a.samples.visits)} زيارة`} />
        <Tile label="الطلبات المسجلة" value={n0(a.orders.lines)} sub={`${n0(a.orders.units)} وحدة في ${n0(a.orders.visits)} زيارة`} />
      </div>
      <div className="mr-two">
        <div>
          <h3>تغطية الأطباء حسب الفئة</h3>
          <table><thead><tr><th>الفئة</th><th className="num">في القائمة</th><th className="num">تمت زيارتهم</th><th className="num">النسبة</th></tr></thead>
            <tbody>{cov.map(c => <tr key={c.cls} className={c.cls === "all" ? "tot" : ""}><td>{CLS[c.cls] || c.cls}</td><td className="num">{n0(c.total)}</td><td className="num">{n0(c.seen)}</td><td className={`num ${tone(c.pct)}`}>{pc(c.pct)}</td></tr>)}</tbody></table>
        </div>
        <div>
          <h3>المتابعات</h3>
          <table><tbody>
            <tr><td>فُتحت خلال الشهر</td><td className="num">{n0(d.followups.opened)}</td></tr>
            <tr><td>أُغلقت خلال الشهر</td><td className="num">{n0(d.followups.closed)}</td></tr>
            <tr><td>متأخرة {d.running ? "حتى اليوم" : "في نهاية الشهر"}</td><td className={`num ${d.followups.overdue ? "bad" : "ok"}`}>{n0(d.followups.overdue)}</td></tr>
          </tbody></table>
        </div>
      </div>
    </section>

    <section className="mr-sec mr-break">
      <h2><i>2</i>المبيعات</h2>
      <div className="mr-tiles">
        <Tile label="مبيعات الشهر" value={sar(s.actual)} sub={s.change === null ? undefined : `${s.change >= 0 ? "▲" : "▼"} ${Math.abs(s.change)}% عن الشهر السابق (${sar(s.prev)})`} />
        <Tile label="هدف الشهر" value={s.target ? sar(s.target) : "—"} />
        <Tile label="نسبة التحقيق" value={pc(s.pct)} tone={tone(s.pct, 100, 80)} />
        <Tile label="منذ بداية السنة" value={sar(s.ytd)} sub={s.ytdTarget ? `${pc(s.ytdPct)} من هدف ${s.targetMonths === 1 ? "شهر واحد" : s.targetMonths === 2 ? "شهرين" : `${s.targetMonths} ${s.targetMonths <= 10 ? "أشهر" : "شهرًا"}`} (${sar(s.ytdTarget)})` : "لا يوجد هدف معتمد"} tone={tone(s.ytdPct, 100, 80)} />
      </div>
      <div className="mr-two">
        <div>
          <h3>أعلى العيادات مبيعًا</h3>
          {s.clinics.length ? <table><thead><tr><th>العيادة</th><th>المدينة</th><th className="num">الفواتير</th><th className="num">المبيعات</th></tr></thead>
            <tbody>{s.clinics.map((c, i) => <tr key={i}><td dir="auto">{c.name}</td><td>{c.city || "—"}</td><td className="num">{n0(c.invoices)}</td><td className="num">{sar(c.value)}</td></tr>)}</tbody></table> : <p className="mr-none">لا توجد مبيعات في هذا الشهر</p>}
        </div>
        <div>
          <h3>المنتجات</h3>
          {s.products.length ? <table><thead><tr><th>المنتج</th><th className="num">الكمية</th><th className="num">المبيعات</th><th className="num">التغير</th></tr></thead>
            <tbody>{s.products.map((p, i) => <tr key={i}><td dir="auto">{p.name}</td><td className="num">{n0(p.qty)}</td><td className="num">{sar(p.value)}</td><td className={`num ${p.change === null ? "" : p.change >= 0 ? "ok" : "bad"}`}>{p.change === null ? "—" : `${p.change >= 0 ? "▲" : "▼"} ${Math.abs(p.change)}%`}</td></tr>)}</tbody></table> : <p className="mr-none">لا توجد مبيعات في هذا الشهر</p>}
        </div>
      </div>
    </section>

    <section className="mr-sec mr-keep">
      <h2><i>3</i>التقييم الشهري</h2>
      {sc ? <div className="mr-score">
        <div className={`mr-big ${tone(sc.score)}`}><b>{sc.score ?? "—"}</b><span>من 100</span>
          {sc.prev !== null && sc.score !== null && <em>{sc.score === sc.prev ? "مساوٍ للشهر السابق" : `${sc.score > sc.prev ? "▲" : "▼"} ${Math.abs(sc.score - sc.prev)} عن الشهر السابق`}</em>}</div>
        <div>
          <table><thead><tr><th>البند</th><th className="num">الوزن</th><th className="num">النتيجة</th><th>التفاصيل</th></tr></thead>
            <tbody>{sc.parts.map(p => <tr key={p.key}><td>{p.label}</td><td className="num">{p.weight}</td><td className={`num ${tone(p.value)}`}>{p.value === null ? "لا يُحتسب" : `${p.value}%`}</td><td className="sm">{partDetail[p.key]}</td></tr>)}</tbody></table>
          {sc.lift && <p className="mr-lift">أكبر فرصة لرفع التقييم: <b>{sc.parts.find(p => p.key === sc.lift)?.label}</b> (حتى {sc.liftPts} درجة).</p>}
        </div>
      </div> : <p className="mr-none">لا يتوفر تقييم لهذا الشهر</p>}
    </section>

    <section className="mr-sec mr-break">
      <h2><i>4</i>المصروفات</h2>
      {d.expenses.lines.length ? <table><thead><tr><th>البند</th><th className="num">العدد</th><th className="num">المقدَّم</th><th className="num">المعتمد</th><th className="num">المرفوض</th><th className="num">قيد المراجعة</th></tr></thead>
        <tbody>{[...d.expenses.lines, d.expenses.total].map((l, i) => <tr key={i} className={i === d.expenses.lines.length ? "tot" : ""}><td>{l.category}</td><td className="num">{n0(l.count)}</td><td className="num">{sar(l.submitted)}</td><td className="num">{sar(l.approved)}</td><td className="num">{sar(l.rejected)}</td><td className="num">{sar(l.pending)}</td></tr>)}</tbody></table>
        : <p className="mr-none">لم تُقدَّم مصروفات في هذا الشهر</p>}
    </section>

    <section className="mr-sec">
      <h2><i>5</i>للمتابعة الشهر القادم</h2>
      <h3>أطباء الفئة A دون زيارة خلال الشهر{d.next.aMissed.total > d.next.aMissed.rows.length ? ` (أول ${d.next.aMissed.rows.length} من ${d.next.aMissed.total})` : ""}</h3>
      {d.next.aMissed.rows.length ? <table><thead><tr><th>الطبيب</th><th>العيادة</th><th>المدينة</th><th className="num">آخر زيارة</th></tr></thead>
        <tbody>{d.next.aMissed.rows.map(x => <tr key={x.id}><td dir="auto">{x.name}</td><td dir="auto">{x.clinic || "—"}</td><td>{x.city || "—"}</td><td className="num">{x.last ? x.last : "لم يُزر"}</td></tr>)}</tbody></table>
        : <p className="mr-none">تمت زيارة جميع أطباء الفئة A في القائمة</p>}
      <h3>متابعات متأخرة{d.next.overdue.total > d.next.overdue.rows.length ? ` (أول ${d.next.overdue.rows.length} من ${d.next.overdue.total})` : ""}</h3>
      {d.next.overdue.rows.length ? <table><thead><tr><th>الطبيب</th><th>العيادة</th><th className="num">تاريخ الاستحقاق</th><th>الملاحظة</th></tr></thead>
        <tbody>{d.next.overdue.rows.map((x, i) => <tr key={i}><td dir="auto">{x.doctor}</td><td dir="auto">{x.clinic || "—"}</td><td className="num">{x.due}</td><td className="sm" dir="auto">{x.note || "—"}</td></tr>)}</tbody></table>
        : <p className="mr-none">لا توجد متابعات متأخرة</p>}
      <h3>عيادات حان موعد طلبها{d.next.reorder.total > d.next.reorder.rows.length ? ` (أول ${d.next.reorder.rows.length} من ${d.next.reorder.total})` : ""}</h3>
      {d.next.reorder.rows.length ? <table><thead><tr><th>العيادة</th><th className="num">الموعد المتوقع</th><th className="num">متوسط الطلب الشهري</th><th>أكثر المنتجات طلبًا</th></tr></thead>
        <tbody>{d.next.reorder.rows.map((x, i) => <tr key={i}><td dir="auto">{x.clinic}</td><td className={`num ${x.days_to < 0 ? "bad" : ""}`}>{x.next}{x.days_to < 0 ? ` (متأخر ${-x.days_to} يوم)` : ""}</td><td className="num">{sar(x.monthly)}</td><td className="sm" dir="auto">{x.top || "—"}</td></tr>)}</tbody></table>
        : <p className="mr-none">لا توجد عيادات يحين موعد طلبها خلال الثلاثين يومًا القادمة</p>}
    </section>

    {ai && <AiSummary repId={d.rep.id} month={d.month} />}

    <footer className="mr-foot">المبالغ بالريال السعودي قبل ضريبة القيمة المضافة · المبيعات من فواتير دفترة لمنتجات المندوب · eliteSkin CRM</footer>
  </article>;
}

function Tile({ label, value, sub, tone: t }: { label: string; value: React.ReactNode; sub?: string; tone?: string }) {
  return <div className="mr-tile"><span>{label}</span><b className={t || ""}>{value}</b>{sub && <small>{sub}</small>}</div>;
}

// Fixed brand colours (globals.css :root tokens) so the paper looks the same in dark mode and in print.
const CSS = `
@page { size: A4; margin: 12mm 11mm; }
.mr-wrap { --n:#10484f; --s:#33b3a6; --ink:#16232b; --mu:#5f7177; --bd:#e3ecec; --soft:#e6f4f2; --light:#f3faf9;
  background:#eef3f3; min-height:100vh; padding:16px 12px 40px; color:var(--ink); }
.mr-bar { max-width:820px; margin:0 auto 12px; display:flex; flex-wrap:wrap; align-items:flex-end; gap:8px; }
.mr-field { display:flex; flex-direction:column; gap:2px; font-size:11px; font-weight:700; color:var(--mu); }
.mr-field select, .mr-field input { height:38px; border:1px solid var(--bd); border-radius:10px; padding:0 10px; background:#fff; color:var(--ink); font-size:13px; }
.mr-btn { display:inline-flex; align-items:center; justify-content:center; height:38px; padding:0 14px; border-radius:10px; font-size:13px; font-weight:700; border:1px solid var(--bd); background:#fff; color:var(--n); cursor:pointer; text-decoration:none; }
.mr-btn:disabled { opacity:.6; cursor:default; }
.mr-primary { background:var(--n); border-color:var(--n); color:#fff; margin-inline-start:auto; }
.mr-page { max-width:820px; margin:0 auto; background:#fff; border-radius:16px; padding:28px 30px; box-shadow:0 10px 30px -18px rgba(16,72,79,.35);
  font-size:12.5px; line-height:1.6; -webkit-print-color-adjust:exact; print-color-adjust:exact; }
.mr-empty { text-align:center; color:var(--mu); padding:40px 0; }
.mr-head { display:flex; justify-content:space-between; align-items:flex-end; gap:16px; border-bottom:3px solid var(--n); padding-bottom:12px; margin-bottom:16px; }
.mr-kicker { font-size:12px; font-weight:800; color:var(--s); }
.mr-head h1 { font-size:24px; font-weight:900; color:var(--n); margin:2px 0 4px; }
.mr-meta { display:flex; flex-wrap:wrap; gap:4px 14px; font-size:12px; color:var(--mu); }
.mr-meta b { color:var(--ink); }
.mr-brand { text-align:left; font-size:10.5px; color:var(--mu); }
.mr-brand img { height:56px; width:auto; display:block; margin-inline-start:auto; }
.mr-sec { margin-top:18px; }
.mr-sec h2 { display:flex; align-items:center; gap:8px; font-size:16px; font-weight:800; color:var(--n); margin:0 0 10px; }
.mr-sec h2 i { font-style:normal; display:grid; place-items:center; width:24px; height:24px; border-radius:999px; background:var(--n); color:#fff; font-size:12px; }
.mr-sec h3 { font-size:13px; font-weight:800; color:var(--n); margin:12px 0 6px; border-right:3px solid var(--s); padding-right:6px; }
.mr-tiles { display:grid; grid-template-columns:repeat(4,1fr); gap:8px; }
.mr-tile { border:1px solid var(--bd); border-radius:12px; padding:9px 11px; background:var(--light); break-inside:avoid; }
.mr-tile span { display:block; font-size:11px; color:var(--mu); }
.mr-tile b { display:block; font-size:19px; font-weight:900; color:var(--n); line-height:1.35; }
.mr-tile small { display:block; font-size:10.5px; color:var(--mu); }
.mr-two { display:grid; grid-template-columns:1.25fr 1fr; gap:14px; }
.mr-page table { width:100%; border-collapse:collapse; font-size:11.5px; }
.mr-page th { background:var(--soft); color:var(--n); border-bottom:2px solid var(--n); text-align:right; padding:5px 6px; font-weight:700; }
.mr-page td { padding:5px 6px; border-bottom:1px solid var(--bd); vertical-align:top; }
.mr-page tr:nth-child(even) td { background:#fafcfc; }
.mr-page tr.tot td { font-weight:800; background:var(--soft); }
.mr-page .num { text-align:left; white-space:nowrap; font-variant-numeric:tabular-nums; }
.mr-page td.sm { font-size:10.5px; color:var(--mu); }
.mr-page thead { display:table-header-group; }
.mr-page tr { break-inside:avoid; }
.ok { color:#0f7a4a !important; } .warn { color:#a86500 !important; } .bad { color:#c0262d !important; }
.mr-score { display:grid; grid-template-columns:150px 1fr; gap:14px; align-items:start; }
.mr-big { border:1px solid var(--bd); border-radius:14px; padding:14px 8px; text-align:center; background:var(--light); }
.mr-big b { display:block; font-size:46px; font-weight:900; line-height:1; }
.mr-big span { display:block; font-size:11px; color:var(--mu); margin-top:4px; }
.mr-big em { display:block; font-style:normal; font-size:11px; font-weight:700; color:var(--mu); margin-top:6px; }
.mr-lift { margin:8px 0 0; font-size:12px; background:#fff7e6; border:1px solid #f3dfb3; border-radius:10px; padding:6px 10px; }
.mr-none { color:var(--mu); font-size:12px; margin:4px 0 8px; }
.mr-ai p { margin:0 0 4px; }
.mr-ai { border:1px solid var(--bd); border-radius:12px; padding:10px 12px; background:var(--light); }
.mr-ai-cta { display:flex; align-items:center; gap:10px; margin-top:18px; } .mr-ai-cta .mr-primary { margin-inline-start:0; }
.mr-err { color:#c0262d; font-size:12px; }
.mr-foot { margin-top:22px; border-top:1px solid var(--bd); padding-top:6px; text-align:center; font-size:10px; color:var(--mu); }
@media (max-width:640px) { .mr-tiles { grid-template-columns:repeat(2,1fr); } .mr-two, .mr-score { grid-template-columns:1fr; } .mr-page { padding:18px 14px; } .mr-head { flex-direction:column-reverse; align-items:stretch; } }
@media print {
  html, body { background:#fff !important; }
  .no-print { display:none !important; }
  .mr-wrap { background:#fff; padding:0; min-height:0; }
  .mr-page { max-width:none; border-radius:0; box-shadow:none; padding:0; }
  .mr-tiles { grid-template-columns:repeat(4,1fr) !important; } .mr-two { grid-template-columns:1.25fr 1fr !important; } .mr-score { grid-template-columns:150px 1fr !important; }
  .mr-break { break-before:page; }
  .mr-keep { break-inside:avoid-page; }
  .mr-sec h2, .mr-sec h3 { break-after:avoid; }
}
`;
