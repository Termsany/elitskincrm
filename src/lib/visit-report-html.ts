import type { RangeReport, RepDayReport } from "@/lib/visit-report";
import type { EVisit } from "@/lib/visit-intel";
import { sar } from "@/lib/fmt";
import { isDoneStatus as isDone } from "@/lib/visit-workflow";
import { OFFICE_KINDS } from "@/lib/office-kinds";
import { arDay, esc, header, shell as page, type ReportAssets } from "@/lib/report-html";

/**
 * The visits report pages as static HTML (A4 portrait, RTL), rendered to PDF by lib/pdf-render.
 * Minimal by design: four numbers, one dense row per visit, a few exception lines; nothing empty is printed.
 * The page and header come from lib/report-html.
 */
/** The reaction dot of a presented product (no reaction: a hollow dot). */
const REACT: Record<string, string> = { interested: "ok", neutral: "mute", not_interested: "bad" };
const USE: Record<string, { label: string; tone: string }> = { current: { label: "يستخدمه", tone: "bad" }, considering: { label: "يفكر فيه", tone: "warn" }, tried: { label: "جرّبه", tone: "" } };
const bandTone = (b: string | null) => b === "excellent" ? "ok" : b === "good" ? "warn" : "bad";
const pct = (a: number, b: number) => b ? Math.round(a / b * 100) : 0;
const meters = (m: number) => m >= 1000 ? `${(m / 1000).toFixed(1)} كم` : `${Math.round(m)} م`;
const clip = (s: string, n: number) => { const t = s.replace(/\s+/g, " ").trim(); return t.length > n ? `${t.slice(0, n - 1).trimEnd()}…` : t; };
const n = (x: number | string) => `<span class="num">${x}</span>`;
const cls = (c: string | null | undefined) => c ? `<span class="cls cls-${esc(c.toUpperCase())}">${esc(c.toUpperCase())}</span>` : "";
const tag = (tone: string, html: string) => `<span class="tag${tone ? ` ${tone}` : ""}">${html}</span>`;
/** «Doctor 1، Doctor 2، Doctor 3 +4». */
const names = (xs: string[], max = 3) => xs.slice(0, max).map(x => `<bdi>${esc(x)}</bdi>`).join("، ") + (xs.length > max ? ` <span class="more">+${xs.length - max}</span>` : "");

const CSS = `
body{font-size:8.8pt;line-height:1.55}
.hd{padding-bottom:9px}
h1{font-size:15pt;margin:0 0 2px}
.hd-meta{font-size:9.6pt}
.hd-side img{height:12mm}
h2{font-size:9.4pt;margin:16px 0 6px}
h2 .count{font-size:7.6pt}
.sum{display:grid;grid-template-columns:repeat(4,1fr);margin-top:14px;border:1px solid var(--line);border-radius:10px}
.sum>div{padding:8px 13px 7px;border-inline-start:1px solid var(--line)}
.sum>div:first-child{border-inline-start:0}
.sum .l{font-size:7.6pt;color:var(--muted)}
.sum .v{font-size:15pt;font-weight:600;color:var(--brand);line-height:1.3}
.sum .v small{font-size:7.6pt;font-weight:500;color:var(--muted);margin-inline-start:3px}
.sum .s{font-size:7.6pt;color:var(--soft)}
.sub-line{font-size:7.6pt;color:var(--muted);margin-top:6px}
.sub-line .sep{color:var(--line);margin:0 6px}
.cls{display:inline-block;min-width:14px;text-align:center;border-radius:4px;font-size:6.6pt;font-weight:700;line-height:1.55;padding:0 3px;margin-inline-start:4px;vertical-align:1px;background:var(--tint2);color:var(--soft)}
.cls-A{background:var(--brand);color:#fff}.cls-B{background:var(--brand-soft);color:var(--brand)}
.tag{display:inline-block;border-radius:4px;padding:0 5px;font-size:6.9pt;font-weight:500;line-height:1.6;margin-inline-start:4px;white-space:nowrap;background:var(--tint2);color:var(--soft)}
.tag.brand{background:var(--brand-soft);color:var(--brand)}.tag.warn{background:#f9efdb;color:#7a5106}.tag.bad{background:#f9e6e6;color:#a3262d}
.tag.flag:before{content:"!";font-weight:700;margin-inline-end:3px}
.vt{font-size:8.3pt;table-layout:fixed}
.vt thead th{background:none;border-bottom:1px solid var(--line);font-size:7.2pt;font-weight:500;color:var(--muted);padding:3px 6px}
.vt tbody{break-inside:avoid}
.vt td{padding:6px 6px;vertical-align:top}
.vt tr.has-note td{border-bottom:0;padding-bottom:1px}
.vt td.note{padding:0 6px 6px;font-size:7.6pt;color:var(--muted)}
.vt td.note>div{display:flex;align-items:baseline;gap:6px}
.vt td.note .tags{flex:0 1 auto}
.vt td.note .tag{margin:0 0 2px 5px}
.vt td.note .txt{flex:1 1 0;min-width:45%;color:var(--soft);white-space:pre-line}
.vt td.note .txt b{font-weight:600;color:var(--ink)}
h3{font-size:8.4pt;font-weight:600;color:var(--soft);margin:10px 0 2px}
h3 .num{color:var(--muted);font-weight:500}
.end{margin-top:18px;padding-top:8px;border-top:1px dashed var(--line)}
.end .line{margin-top:6px}
.vt .doc{font-weight:600;color:var(--ink)}
.vt .where{font-size:7.4pt;color:var(--muted);margin-inline-start:6px}
.vt .time{font-weight:600;color:var(--brand)}
.vt .when{font-size:7pt;color:var(--muted);margin-top:1px}
.vt .q{font-weight:600}
.vt .q.ok{color:#1b6b47}.vt .q.warn{color:#7a5106}.vt .q.bad{color:#a3262d}
.vt .pend{display:block;font-size:6.6pt;color:#7a5106}
.pill{font-size:7pt;padding:0 6px}
.prod{display:inline-block;white-space:nowrap;margin-inline-end:9px;font-size:7.8pt}
.prod i{display:inline-block;width:6px;height:6px;border-radius:50%;margin-inline-end:4px;vertical-align:1px;background:#fff;box-shadow:inset 0 0 0 1px #b7c2c3}
.prod i.ok{background:#3a9d72;box-shadow:none}.prod i.mute{background:#b7c2c3;box-shadow:none}.prod i.bad{background:#d65a5f;box-shadow:none}
.alerts{break-inside:avoid;list-style:none;margin:0;padding:8px 13px;background:var(--tint);border-radius:9px;font-size:8.1pt;color:var(--soft)}
.alerts li{margin:1px 0}
.alerts b{font-weight:600;color:var(--ink);margin-inline-end:4px}
.alerts li:before{content:"";display:inline-block;width:5px;height:5px;border-radius:50%;background:#e0a43a;margin-inline-end:7px;vertical-align:1px}
.alerts li.red:before{background:#d65a5f}
.more{color:var(--muted);font-size:7.4pt}
.line{font-size:8.1pt;color:var(--soft);margin-top:14px}
.line b{font-weight:600;color:var(--ink);margin-inline-end:6px}
.line .dim{color:var(--muted)}
.empty-day{margin-top:14px;padding:12px 14px;border:1px solid var(--line);border-radius:10px}
.empty-day .t{font-size:10.5pt;font-weight:600;color:var(--brand)}
.empty-day .s{font-size:8pt;color:var(--muted)}
.sign{display:grid;grid-template-columns:1.4fr 1fr 1fr;gap:18px;margin-top:30px;break-inside:avoid}
.sign div{border-top:1px solid #c9d2d3;padding-top:4px;font-size:7.6pt;color:var(--muted)}
`;
const shell = (title: string, a: ReportAssets, body: string) => page(title, a, body, CSS);

const sumCell = (label: string, value: string, sub = "") => `<div><div class="l">${label}</div><div class="v">${value}</div>${sub ? `<div class="s">${sub}</div>` : ""}</div>`;
const subLine = (parts: Array<string | number | false | null | undefined>) => { const xs = parts.filter(Boolean); return xs.length ? `<div class="sub-line">${xs.join(`<span class="sep">|</span>`)}</div>` : ""; };
const bandsText = (b: { excellent: number; good: number; weak: number }) =>
  [b.excellent && `ممتازة ${n(b.excellent)}`, b.good && `جيدة ${n(b.good)}`, b.weak && `ضعيفة ${n(b.weak)}`].filter(Boolean).join(" · ");
const alertList = (xs: Array<{ red?: boolean; html: string }>) => xs.length
  ? `<h2>تنبيهات</h2><ul class="alerts">${xs.slice(0, 5).map(x => `<li${x.red ? ` class="red"` : ""}>${x.html}</li>`).join("")}</ul>` : "";
const alert = (label: string, items: string[], red = false) => items.length ? [{ red, html: `<b>${label} <span class="num">(${items.length})</span></b>${names([...new Set(items)])}` }] : [];
const signature = `<div class="sign"><div>مدير المبيعات</div><div>التوقيع</div><div>التاريخ</div></div>`;

/** A location problem worth a marker: far from the clinic, a burst or rapid sequence, no GPS or weak accuracy. Good fixes print nothing. */
function gpsTags(v: EVisit) {
  const out: string[] = [];
  for (const f of v.flags) {
    if (f.code === "far" && v.distance_m !== null) out.push(tag("bad flag", `بعيد عن العيادة ${esc(meters(v.distance_m))}`));
    else if (f.code === "burst") out.push(tag("bad flag", `تسجيل جماعي (${n(v.burst_clinics)} عيادات)`));
    else if (f.code === "rapid") out.push(tag("warn flag", "تسجيل متتابع سريع"));
    else if (f.code === "no_gps") out.push(tag("warn flag", "بدون GPS"));
    else if (f.code === "weak_gps" && v.accuracy_m !== null) out.push(tag("warn flag", `دقة GPS ${n(Math.round(v.accuracy_m))} م`));
  }
  return out.join("");
}
const products = (xs: EVisit["presented"]) => xs.map(p => `<span class="prod"><i class="${REACT[p.reaction] || ""}"></i><span dir="auto">${esc(clip(p.name, 22))}</span></span>`).join("");

type DayVisit = RepDayReport["visits"][number];
function visitRow(v: DayVisit) {
  const units = (xs: Array<{ quantity: number }>) => xs.reduce((s, x) => s + x.quantity, 0);
  const samples = units(v.sampleItems), orders = units(v.orderItems), pending = v.orderItems.some(o => o.status === "pending");
  const tags = [
    v.coach ? tag("brand", `مرافقة: ${esc(v.coach)}`) : "",
    ...v.competitors.map(c => tag(USE[c.usage]?.tone || "", `منافس: <bdi>${esc(clip(c.name, 24))}</bdi> · ${USE[c.usage]?.label || ""}${c.price !== null ? ` · ${esc(sar(c.price))}` : ""}`)),
    gpsTags(v),
  ].join("");
  // the notes are what the manager reads: printed in full (bounded only against a runaway paste)
  const note = [v.notes.trim() && esc(clip(v.notes, 600)), v.follow_up_note?.trim() && `<b>متابعة:</b> ${esc(clip(v.follow_up_note, 300))}`].filter(Boolean).join("\n");
  const when = [v.follow_up_at && `متابعة ${esc(arDay(v.follow_up_at.slice(0, 10), { day: "numeric", month: "short" }))}`, v.detail_sec >= 60 && `بروشور ${n(Math.round(v.detail_sec / 60))} د`].filter(Boolean).join(" · ");
  const meta = (tags ? `<span class="tags">${tags}</span>` : "") + (note ? `<span class="txt">${note}</span>` : "");
  return `<tbody><tr${meta ? ` class="has-note"` : ""}>
<td class="time num">${esc(v.hm)}</td>
<td><span class="doc" dir="auto">${esc(v.doctor_name)}</span>${cls(v.classification)} <span class="where">${esc([v.clinic_name, v.city].filter(Boolean).join(" · "))}</span>${when ? `<div class="when">${when}</div>` : ""}</td>
<td>${products(v.presented)}</td>
<td class="c num">${samples || ""}</td>
<td class="c">${orders ? `${n(orders)}${pending ? `<span class="pend">معلّق</span>` : ""}` : ""}</td>
<td class="c">${v.score !== null ? `<span class="q num ${bandTone(v.band)}">${v.score}</span>` : ""}</td>
</tr>${meta ? `<tr><td></td><td class="note" colspan="5"><div>${meta}</div></td></tr>` : ""}</tbody>`;
}

/** Planned doctors as one line: the ones still owed, then (dimmed) the ones visited on another day of the week. */
function planLine(label: string, all: RepDayReport["planned"], skip = new Set<string>()) {
  const xs = all.filter(p => !skip.has(p.doctor_id));
  if (!xs.length) return "";
  const who = (ys: typeof xs) => ys.map(p => `<span dir="auto">${esc(p.doctor_name)}</span>${cls(p.classification)}`).join("، ");
  const open = xs.filter(p => !p.done_week), week = xs.filter(p => p.done_week);
  return `<div class="line"><b>${label} <span class="num">(${xs.length})</span></b>${who(open)}${week.length ? `${open.length ? " · " : ""}<span class="dim">زارهم في يوم آخر من الأسبوع: ${who(week)}</span>` : ""}</div>`;
}
function officeLine(rows: RepDayReport["office"]) {
  if (!rows.length) return "";
  const total = rows.reduce((s, o) => s + o.minutes, 0);
  return `<div class="line"><b>العمل المكتبي <span class="num">(${total} د)</span></b>${rows.map(o => [esc(OFFICE_KINDS[o.kind]?.label || o.kind),
    o.from_time && o.to_time ? n(`${esc(o.from_time)}–${esc(o.to_time)}`) : `${n(o.minutes)} د`, o.note.trim() ? `<span class="dim">${esc(clip(o.note, 60))}</span>` : ""].filter(Boolean).join(" ")).join(" · ")}</div>`;
}

/** The day's exceptions, most serious first, at most five lines. */
function dayAlerts(d: RepDayReport) {
  const done = d.visits.filter(v => isDone(v.status));
  const who = (v: DayVisit) => v.doctor_name;
  return [
    ...alert("موقع غير مطابق", done.filter(v => v.flags.some(f => f.code === "far" || f.code === "burst")).map(who), true),
    ...alert("جودة ضعيفة", done.filter(v => v.band === "weak").map(who)),
    ...alert("يستخدم منافسًا حاليًا", done.flatMap(v => v.competitors.filter(c => c.usage === "current").map(c => `${v.doctor_name} (${c.name})`))),
    ...alert("غير مهتم", done.flatMap(v => v.presented.filter(p => p.reaction === "not_interested").map(p => `${v.doctor_name} (${p.name})`))),
    ...alert("بدون ملاحظات", done.filter(v => v.flags.some(f => f.code === "no_notes")).map(who)),
    ...alert("موقع ضعيف أو غير مسجّل", done.filter(v => v.flags.some(f => f.code === "no_gps" || f.code === "weak_gps")).map(who)),
  ];
}

/** Postponed, then cancelled (only the planned ones: a cancelled visit is not a visit), each with the rep's reason; the report's last lines. */
function notVisitedLines(d: RepDayReport) {
  const postponed = d.visits.filter(v => v.status !== "cancelled" && !isDone(v.status));
  const cancelled = d.visits.filter(v => v.status === "cancelled" && v.planned);
  const line = (label: string, vs: DayVisit[]) => vs.length ? `<div class="line"><b>${label} <span class="num">(${vs.length})</span></b>${vs.map(v =>
    `<span dir="auto">${esc(v.doctor_name)}</span>${cls(v.classification)}${v.notes.trim() ? ` <span class="dim">${esc(clip(v.notes, 120))}</span>` : ""}`).join(" · ")}</div>` : "";
  return { html: line("مؤجلة", postponed) + line("ملغاة من الخطة", cancelled), doctors: new Set([...postponed, ...cancelled].map(v => v.doctor_id)) };
}

const VISIT_HEAD = `<thead><tr><th style="width:11mm">الوقت</th><th>الطبيب</th><th style="width:40%">المنتجات</th><th class="c" style="width:11mm">عينات</th><th class="c" style="width:11mm">طلبات</th><th class="c" style="width:11mm">الجودة</th></tr></thead>`;
const visitTable = (vs: DayVisit[]) => `<table class="vt">${VISIT_HEAD}\n${vs.map(visitRow).join("\n")}\n</table>`;

/**
 * One rep, one day: four numbers, the completed visits (from the plan, then outside it) with their notes in full, what the plan
 * still owes, the exceptions, office time; postponed then planned-and-cancelled visits close the report.
 */
export function repDayHtml(d: RepDayReport, a: ReportAssets, generatedAt = new Date()) {
  const k = d.kpi, adh = d.adherence;
  const head = header(a, "تقرير الزيارات اليومي", [`<b>${esc(d.rep.name)}</b>`, esc(arDay(d.day))], generatedAt);
  const title = `تقرير يوم ${d.day} - ${d.rep.name}`;
  const done = d.visits.filter(v => isDone(v.status)), inPlan = done.filter(v => v.planned), outPlan = done.filter(v => !v.planned);
  const rest = notVisitedLines(d);
  const tail = rest.html ? `<div class="end">${rest.html}</div>` : "";
  if (!done.length) {
    const why = d.leave ? "المندوب في إجازة معتمدة في هذا اليوم" : d.planned.length ? "" : "لا توجد خطة لهذا اليوم";
    return shell(title, a, `${head}
<div class="empty-day"><div class="t">لم تُسجَّل أي زيارة مكتملة في هذا اليوم</div>${why ? `<div class="s">${why}</div>` : ""}</div>
${planLine("في خطة اليوم", d.planned, rest.doctors)}
${officeLine(d.office)}
${tail}
${signature}`);
  }
  const scored = d.bands.excellent + d.bands.good + d.bands.weak;
  const span = (() => {
    if (!d.first || !d.last || d.first === d.last) return d.first ? n(d.first) : "";
    const [h1, m1] = d.first.split(":").map(Number), [h2, m2] = d.last.split(":").map(Number), m = h2 * 60 + m2 - h1 * 60 - m1;
    return `${n(d.first)} – ${n(d.last)}${m >= 60 ? ` (${n(Math.floor(m / 60))} س ${n(m % 60)} د)` : m > 0 ? ` (${n(m)} د)` : ""}`;
  })();
  const ordersUnits = done.reduce((s, v) => s + v.orderItems.reduce((x, o) => x + o.quantity, 0), 0);
  const summary = `<div class="sum">
${sumCell("الزيارات المكتملة", `${n(k.visits)}<small>زيارة</small>`, [inPlan.length && `من الخطة ${n(inPlan.length)}`, outPlan.length && `خارجها ${n(outPlan.length)}`].filter(Boolean).join(" · "))}
${adh.planned ? sumCell("تنفيذ الخطة", n(`${pct(adh.done, adh.planned)}%`), `${n(`${adh.done}/${adh.planned}`)} من خطة اليوم`) : ""}
${scored ? sumCell("متوسط الجودة", n(`${k.avgQuality}<small>/100</small>`), bandsText(d.bands)) : ""}
${sumCell("العينات · الطلبات", `${n(d.sampleUnits)} · ${n(k.orders)}`, ordersUnits ? `${n(ordersUnits)} وحدة مطلوبة` : "")}
</div>
${subLine([span, `${n(k.doctors)} طبيب في ${n(k.clinics)} عيادة`,
    (["A", "B", "C"] as const).filter(c => d.classes[c]).map(c => `${cls(c)} ${n(d.classes[c])}`).join(" ") || null,
    k.followups && `متابعات ${n(k.followups)}`, k.presented && `اهتمام بالمنتجات ${n(`${k.positivePct}%`)} من ${n(k.presented)} عرض`, d.leave && "إجازة معتمدة"])}`;
  return shell(title, a, `${head}
${summary}
<h2>الزيارات المكتملة <span class="count num">${done.length}</span></h2>
${inPlan.length ? `<h3>من الخطة <span class="num">(${inPlan.length})</span></h3>${visitTable(inPlan)}` : ""}
${outPlan.length ? `<h3>خارج الخطة <span class="num">(${outPlan.length})</span></h3>${visitTable(outPlan)}` : ""}
${planLine("لم يُزر من الخطة", d.missed, rest.doctors)}
${alertList(dayAlerts(d))}
${officeLine(d.office)}
${tail}
${signature}`);
}

/** Several days or the whole team: four numbers, a row per rep (or per day for one rep), the top exceptions. */
export function rangeHtml(d: RangeReport, a: ReportAssets, generatedAt = new Date()) {
  const k = d.kpi, planned = d.adherence.reduce((s, x) => s + x.planned, 0), done = d.adherence.reduce((s, x) => s + x.done, 0);
  const period = d.from === d.to ? arDay(d.from) : `${arDay(d.from, { day: "numeric", month: "long" })} — ${arDay(d.to, { day: "numeric", month: "long", year: "numeric" })}`;
  const head = header(a, "تقرير الزيارات", [`<b>${esc(d.repName || "كل الفريق")}</b>`, esc(period)], generatedAt);
  const title = `تقرير الزيارات ${d.from} - ${d.to}`;
  if (!k.visits) return shell(title, a, `${head}<div class="empty-day"><div class="t">لا توجد زيارات في هذه الفترة</div>${planned ? `<div class="s">كان في الخطة ${n(planned)} زيارة</div>` : ""}</div>`);
  const act = d.visits.filter(v => isDone(v.status));
  const scored = d.bands.excellent + d.bands.good + d.bands.weak;
  const summary = `<div class="sum">
${sumCell("الزيارات المكتملة", `${n(k.visits)}<small>زيارة</small>`, planned ? `من الخطة ${n(`${done}/${planned}`)} · التزام ${n(`${pct(done, planned)}%`)}` : "بدون خطط")}
${scored ? sumCell("متوسط الجودة", n(`${k.avgQuality}<small>/100</small>`), bandsText(d.bands)) : ""}
${sumCell("العينات", n(k.samples))}
${sumCell("الطلبات", n(k.orders))}
</div>
${subLine([`${n(k.doctors)} طبيب في ${n(k.clinics)} عيادة`, k.followups && `متابعات ${n(k.followups)}`,
    k.presented && `اهتمام بالمنتجات ${n(`${k.positivePct}%`)} من ${n(k.presented)} عرض`, k.detailMin && `عرض البروشورات ${n(k.detailMin)} د`,
    k.postponed && `مؤجلة ${n(k.postponed)}`, k.cancelled && `ملغاة ${n(k.cancelled)}`])}`;
  // one rep over several days: a row per day; the team: a row per rep
  const byDay = !!d.repName;
  const groups = new Map<string, EVisit[]>();
  if (!byDay) for (const x of d.adherence) if (x.planned) groups.set(x.rep_id, []);
  for (const v of act) { const key = byDay ? v.day : v.rep_id; groups.set(key, [...(groups.get(key) || []), v]); }
  const avg = (vs: EVisit[]) => { const s = vs.filter(v => v.score !== null); return s.length ? Math.round(s.reduce((x, v) => x + v.score!, 0) / s.length) : null; };
  const rows = [...groups.entries()].map(([key, vs]) => {
    const adh = byDay ? undefined : d.adherence.find(x => x.rep_id === key);
    return { key, label: byDay ? arDay(key, { weekday: "long", day: "numeric", month: "short" }) : vs[0]?.rep_name || adh?.rep_name || "", vs, q: avg(vs), adh };
  })
    .sort((x, y) => byDay ? x.key.localeCompare(y.key) : (y.q ?? -1) - (x.q ?? -1) || y.vs.length - x.vs.length);
  const table = `<h2>${byDay ? "الأيام" : "المناديب"}</h2><table class="vt"><thead><tr><th>${byDay ? "اليوم" : "المندوب"}</th><th class="c">المكتملة</th><th class="c">من الخطة</th><th class="c">خارج الخطة</th>${byDay ? "" : `<th class="c">تنفيذ الخطة</th>`}<th class="c">متوسط الجودة</th><th class="c">العينات</th><th class="c">الطلبات</th></tr></thead><tbody>
${rows.map(r => `<tr><td class="doc">${esc(r.label)}</td><td class="c num">${r.vs.length}</td><td class="c num">${r.vs.filter(v => v.planned).length || ""}</td><td class="c num">${r.vs.filter(v => !v.planned).length || ""}</td>${byDay ? "" : `<td class="c">${r.adh?.planned ? `${n(`${pct(r.adh.done, r.adh.planned)}%`)} <span class="more num">${r.adh.done}/${r.adh.planned}</span>` : ""}</td>`}
<td class="c">${r.q !== null ? `<span class="q num ${r.q >= 75 ? "ok" : r.q >= 50 ? "warn" : "bad"}">${r.q}</span>` : ""}</td><td class="c num">${r.vs.reduce((s, v) => s + v.samples, 0) || ""}</td><td class="c num">${r.vs.reduce((s, v) => s + v.orders, 0) || ""}</td></tr>`).join("")}
</tbody></table>`;
  const who = (v: EVisit) => byDay ? v.doctor_name : `${v.doctor_name} (${v.rep_name})`;
  const lowPlan = d.adherence.filter(x => x.planned && x.done / x.planned < 0.7).map(x => `${x.rep_name} ${pct(x.done, x.planned)}%`);
  // the products doctors turned down, the most refused first
  const refused = act.flatMap(v => v.presented.filter(p => p.reaction === "not_interested").map(p => p.name));
  const times = (x: string) => refused.filter(y => y === x).length;
  const alerts = [
    ...alert("موقع غير مطابق", act.filter(v => !v.rating && v.flags.some(f => f.code === "far" || f.code === "burst")).map(who), true),
    ...(byDay ? [] : alert("التزام بالخطة أقل من 70%", lowPlan)),
    ...alert("جودة ضعيفة", act.filter(v => v.band === "weak").map(who)),
    ...alert("غير مهتم", [...refused].sort((x, y) => times(y) - times(x))),
    ...alert("بدون ملاحظات", act.filter(v => v.flags.some(f => f.code === "no_notes")).map(who)),
  ];
  return shell(title, a, `${head}
${summary}
${alertList(alerts)}
${table}`);
}
