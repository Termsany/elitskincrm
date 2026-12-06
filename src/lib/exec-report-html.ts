import type { ExecReport } from "@/lib/exec-report-core";
import type { Change } from "@/lib/growth-core";
import { arDay, arStamp, dash, esc, header, kpi, shell, type ReportAssets } from "@/lib/report-html";

/** The monthly executive report as an A4 page (lib/report-html design), rendered to PDF by lib/pdf-render. */
const CSS = `
.cols{display:grid;grid-template-columns:1fr 1fr;gap:10px}
.cols h3{margin:0 0 5px;font-size:8.6pt;font-weight:600;color:var(--soft)}
.up{color:#1b6b47}.down{color:#a3262d}
.row .v{font-weight:600;white-space:nowrap}
.row .p{min-width:13mm;text-align:left;color:var(--muted);font-size:8.2pt}
.share{display:flex;gap:18px;align-items:center}
.share .stack{flex:1}
.dec{border:1px solid var(--line);border-radius:10px;padding:8px 13px;margin-bottom:7px;break-inside:avoid}
.dec b{display:block;font-weight:600;color:var(--brand);font-size:9.4pt}
.dec ul{margin:3px 0 0;padding:0 16px 0 0;color:var(--soft)}
.dec li{margin:1px 0}
.more{color:var(--muted)}
`;

const money = (n: number) => `${Math.round(n).toLocaleString("en-US")}`;
const sarHtml = (n: number) => `<span class="num">${money(n)}</span> ر.س`;
const signed = (n: number) => `${n > 0 ? "+" : n < 0 ? "−" : ""}${money(Math.abs(n))}`;
const pctTxt = (p: number) => `${p > 0 ? "+" : p < 0 ? "−" : ""}${Math.abs(p)}%`;
export const monthAr = (m: string) => arDay(`${m}-01`, { month: "long", year: "numeric" });
const lyMonthAr = (m: string) => monthAr(`${Number(m.slice(0, 4)) - 1}${m.slice(4)}`);

/** Growth as «+12%» (or «جديد» when last year was zero; «—» without last year). */
const growth = (c: Change) => c.ly === null ? "—" : c.pct === null ? (c.cur > 0 ? "جديد" : "—") : pctTxt(c.pct);
const tone = (n: number | null) => n === null || n === 0 ? "" : n > 0 ? "up" : "down";

function moverList(title: string, m: ExecReport["movers"]["products"], covered: boolean) {
  const rows = [...m.up.map(r => ({ ...r, dir: "up" })), ...m.down.map(r => ({ ...r, dir: "down" }))];
  const body = !covered ? `<div class="empty"><div class="s">لا تتوفر مقارنة بالعام الماضي</div></div>`
    : !rows.length ? `<div class="empty"><div class="s">لا تغيّر عن العام الماضي</div></div>`
    : `<div class="rows">${rows.map(r => `<div class="row"><div class="grow"><span dir="auto">${esc(r.name)}</span><div class="sub">${sarHtml(r.cur)} مقابل ${sarHtml(r.ly ?? 0)}</div></div>
<span class="v num ${r.dir}">${signed(r.diff ?? 0)}</span><span class="p num">${r.pct === null ? "جديد" : pctTxt(r.pct)}</span></div>`).join("")}</div>`;
  return `<div><h3>${title}</h3>${body}</div>`;
}

function names(title: string, l: ExecReport["customers"]["newList"], count: number) {
  const body = !count ? `<div class="empty"><div class="s">لا يوجد</div></div>`
    : `<div class="rows">${l.shown.map(c => `<div class="row"><div class="grow"><span dir="auto">${esc(c.name)}</span><div class="sub">${esc(c.rep || "بلا مندوب")}</div></div><span class="num">${money(c.value12)}</span></div>`).join("")}
${l.more ? `<div class="row more">و ${l.more} أخرى</div>` : ""}</div>`;
  return `<div><h3>${title} <span class="num">(${count})</span></h3>${body}</div>`;
}

export const execFooter = (generatedAt: Date) => `Elite Skin · التقرير التنفيذي الشهري · تاريخ الإنشاء ${arStamp(generatedAt)}`;

/** Headline, what moved the month, customer movement, the reps and «يحتاج قرارك». */
export function execHtml(d: ExecReport, a: ReportAssets, generatedAt = new Date()) {
  const m = monthAr(d.month), c = d.customers;
  const head = header(a, "التقرير التنفيذي الشهري", [`<b>${esc(m)}</b>`, "الشركة كاملة"], generatedAt);
  const ach = (p: number | null, t: number) => t > 0 ? `من هدف ${sarHtml(t)} · <span class="num">${p}%</span>` : "لا يوجد هدف";
  const kpis = `<div class="kpis">
${kpi(sarHtml(d.sales.month.cur), "مبيعات الشهر", ach(d.achieved.month, d.target.month), d.target.month > 0 ? d.achieved.month ?? 0 : undefined)}
${kpi(sarHtml(d.sales.ytd.cur), "منذ بداية السنة", ach(d.achieved.ytd, d.target.ytd), d.target.ytd > 0 ? d.achieved.ytd ?? 0 : undefined)}
${kpi(`<span class="num ${tone(d.sales.month.pct)}">${growth(d.sales.month)}</span>`, "النمو عن العام الماضي",
    d.covered.month ? `${esc(lyMonthAr(d.month))}: ${sarHtml(d.sales.month.ly ?? 0)}${d.covered.ytd ? `<br>منذ بداية السنة <span class="num ${tone(d.sales.ytd.pct)}">${growth(d.sales.ytd)}</span>` : ""}` : "لا تتوفر بيانات العام الماضي في دفترة")}
${kpi(`<span class="num">${c.active}</span><small>عميل</small>`, "العملاء النشطون", `بداية الشهر <span class="num">${c.activeBefore}</span> · الصافي <span class="num">${c.net > 0 ? "+" : ""}${c.net}</span>`)}
</div>`;
  const moversHtml = `<div class="cols">${moverList("المنتجات", d.movers.products, d.covered.month)}${moverList("المناديب", d.movers.reps, d.covered.month)}</div>`;
  const custKpis = `<div class="kpis">
${kpi(`<span class="num">${c.new.length}</span>`, "عملاء جدد", "أول شراء لهم في الشهر")}
${kpi(`<span class="num">${c.returned}</span>`, "عملاء عائدون", "بعد انقطاع أكثر من 90 يومًا")}
${kpi(`<span class="num">${c.lost.length}</span>`, "عملاء مفقودون", "مرّت 90 يومًا على آخر شراء")}
${kpi(`<span class="num">${c.net > 0 ? "+" : ""}${c.net}</span>`, "الصافي", "الجدد والعائدون ناقص المفقودين")}
</div>`;
  const conc = c.top10 === null ? "" : `<div class="panel share" style="margin-top:7px"><div>أكبر 10 عملاء: <b class="num">${c.top10}%</b> من مبيعات آخر 12 شهرًا${c.topName ? ` · أكبرهم ${esc(c.topName)}: <b class="num">${c.top1}%</b>` : ""}</div>
<div class="stack"><i style="width:${c.top10}%;background:#10484f"></i></div></div>`;
  const repTable = !d.reps.length ? `<div class="empty"><div class="t">لا يوجد مناديب نشطون</div></div>` : `<table><thead><tr><th>المندوب</th><th class="c">المبيعات</th><th class="c">الهدف</th><th class="c">التحقيق</th><th class="c">التقييم الشهري</th><th class="c">زيارات الخطة</th><th class="c">الزيارات المنجزة</th><th class="c">التغطية</th></tr></thead><tbody>
${d.reps.map(r => `<tr><td><b style="font-weight:600">${esc(r.name)}</b></td><td class="c num">${money(r.sales)}</td><td class="c num">${r.target ? money(r.target) : dash}</td>
<td class="c">${r.pct === null ? dash : `<span class="pill ${r.pace === "good" ? "ok" : r.pace === "warn" ? "warn" : "bad"} num">${r.pct}%</span>`}</td>
<td class="c">${r.score === null ? dash : `<span class="num">${r.score}</span><span class="sub">/100</span>`}</td>
<td class="c">${r.planned ? `<span class="num">${r.planDone}/${r.planned}</span> <span class="sub num">(${r.plan}%)</span>` : dash}</td>
<td class="c num">${r.completed}</td><td class="c">${r.coverage === null ? dash : `<span class="num">${r.coverage}%</span>`}</td></tr>`).join("")}
</tbody></table>`;
  const decisions = d.decisions.length ? d.decisions.map(x => `<div class="dec"><b>${esc(x.title)}</b><ul>${x.lines.map(l => `<li>${esc(l)}</li>`).join("")}</ul></div>`).join("")
    : `<div class="empty"><div class="s">لا توجد بنود تحتاج قرارك هذا الشهر</div></div>`;
  return shell(`التقرير التنفيذي - ${m}`, a, `${head}
<h2>الصورة العامة</h2>${kpis}
<h2>ما الذي حرّك الشهر مقارنة بالعام الماضي</h2>${moversHtml}
<h2>حركة العملاء</h2>${custKpis}${conc}
<div class="cols" style="margin-top:9px">${names("العملاء الجدد", c.newList, c.new.length)}${names("العملاء المفقودون", c.lostList, c.lost.length)}</div>
<h2>المناديب</h2>${repTable}
<h2>يحتاج قرارك</h2>${decisions}
<div class="note">المبيعات من دفترة، صافية بعد المرتجعات وبدون ضريبة. العميل النشط: اشترى خلال آخر 90 يومًا. قيمة العميل: مشترياته في آخر 12 شهرًا. التقييم الشهري والتغطية بتعريف صفحة المناديب.</div>`, CSS);
}
