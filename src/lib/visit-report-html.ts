import type { RangeReport, RepDayReport } from "@/lib/visit-report";
import { sar } from "@/lib/fmt";
import { visitStatusLabel, VISIT_STATUS } from "@/lib/visit-workflow";
import { OFFICE_KINDS } from "@/lib/office-kinds";
import { USAGE } from "@/lib/competitors-core";
import { arDay, arStamp, BAD, dash, esc, header, kpi, NEUTRAL, OK, shell as page, WARN, type ReportAssets } from "@/lib/report-html";

/**
 * The visits report pages as static HTML (A4 portrait, RTL), rendered to PDF by lib/pdf-render.
 * The page, header, tiles and tables come from lib/report-html; this file adds the visit cards and the sign-off.
 */
const BAND: Record<string, string> = { excellent: "ممتازة", good: "جيدة", weak: "ضعيفة" };
const REACT: Record<string, { label: string; tone: string }> = { interested: { label: "مهتم", tone: "ok" }, neutral: { label: "محايد", tone: "mute" }, not_interested: { label: "غير مهتم", tone: "bad" } };
const TONE_OF: Record<string, string> = { success: "ok", warn: "warn", danger: "bad", info: "mute", neutral: "mute" };
const statusPill = (s: string) => `<span class="pill ${TONE_OF[VISIT_STATUS[s]?.tone || "neutral"]}">${esc(visitStatusLabel(s))}</span>`;
const bandTone = (b: string | null) => b === "excellent" ? "ok" : b === "good" ? "warn" : b === "weak" ? "bad" : "mute";
const pct = (a: number, b: number) => b ? Math.round(a / b * 100) : 0;
const meters = (m: number) => m >= 1000 ? `${(m / 1000).toFixed(1)} كم` : `${Math.round(m)} م`;
const duration = (sec: number) => { const m = Math.floor(sec / 60), s = sec % 60; return m ? `${m} د${s ? ` ${s} ث` : ""}` : `${s} ث`; };
const cls = (c: string | null | undefined) => c ? `<span class="cls cls-${esc(c.toUpperCase())}">${esc(c.toUpperCase())}</span>` : "";

const CSS = `
.cpair{display:inline-flex;align-items:center;gap:3px;margin-inline-end:10px}.cpair .cls{margin:0}
.cls{display:inline-block;min-width:17px;text-align:center;border-radius:5px;font-size:7.5pt;font-weight:700;line-height:1.6;padding:0 4px;margin-inline-start:5px;vertical-align:1px;background:var(--tint2);color:var(--soft)}
.cls-A{background:var(--brand);color:#fff}.cls-B{background:var(--brand-soft);color:var(--brand)}
.visit{border:1px solid var(--line);border-radius:11px;margin-bottom:9px;break-inside:avoid;overflow:hidden}
.v-head{display:flex;align-items:center;gap:12px;padding:9px 13px;background:var(--tint)}
.v-time{width:16mm;flex-shrink:0;text-align:center;border-inline-end:1px solid var(--line);padding-inline-end:10px}
.v-time b{display:block;font-size:13pt;font-weight:600;color:var(--brand);line-height:1.2}
.v-time small{font-size:7.5pt;color:var(--muted)}
.v-who{flex:1;min-width:0}
.v-doc{font-size:10.8pt;font-weight:600;line-height:1.35}
.v-clinic{font-size:8.4pt;color:var(--muted)}
.v-tags{display:flex;gap:4px;flex-wrap:wrap;justify-content:flex-end;max-width:52mm}
.v-score{width:15mm;flex-shrink:0;text-align:center;border-radius:8px;padding:3px 0 2px;background:#fff;border:1px solid var(--line)}
.v-score b{display:block;font-size:13pt;font-weight:600;line-height:1.15}
.v-score span{font-size:7.3pt;font-weight:600}
.v-score.ok b,.v-score.ok span{color:#1b6b47}.v-score.warn b,.v-score.warn span{color:#7a5106}.v-score.bad b,.v-score.bad span{color:#a3262d}.v-score.mute b,.v-score.mute span{color:var(--faint)}
.v-body{padding:7px 13px 9px}
.fields{display:grid;grid-template-columns:1.35fr 1fr 1fr;gap:6px 16px}
.f label{display:block;font-size:7.6pt;font-weight:500;color:var(--muted);margin-bottom:1px}
.f .val{font-size:8.9pt}
.f ul{list-style:none;margin:0;padding:0}
.f li{display:flex;justify-content:space-between;gap:6px;align-items:baseline}
.f li .pill{font-size:7.2pt}
.f .q{color:var(--muted)}
.notes{margin-top:7px;background:var(--tint);border-radius:8px;padding:6px 10px;font-size:8.9pt;color:var(--soft);white-space:pre-wrap}
.notes b{font-weight:500;color:var(--muted);font-size:7.6pt;display:block}
.comp{margin-top:7px;display:flex;gap:10px;align-items:baseline;font-size:8.6pt}
.comp>b{font-size:7.6pt;font-weight:500;color:var(--muted);flex-shrink:0}
.comp ul{list-style:none;margin:0;padding:0;flex:1}.comp li{margin-bottom:1px}.comp .q{color:var(--muted)}
.flags{margin-top:6px;font-size:8.2pt;color:#a3262d}
.flags.amber{color:#7a5106}
.sign{display:grid;grid-template-columns:1.4fr 1fr 1fr;gap:18px;margin-top:26px;break-inside:avoid}
.sign div{border-top:1px solid #b9c4c5;padding-top:5px;font-size:8.3pt;color:var(--muted)}
.sign-box{margin-top:18px;break-inside:avoid}
.sign-box .lines{border:1px solid var(--line);border-radius:10px;height:22mm;background:repeating-linear-gradient(#fff 0 7mm,var(--line) 7mm calc(7mm + 1px))}
`;

const shell = (title: string, a: ReportAssets, body: string) => page(title, a, body, CSS);
const signature = `<div class="sign-box"><h2>ملاحظات واعتماد مدير المبيعات</h2><div class="lines"></div></div>
<div class="sign"><div>اسم المدير</div><div>التوقيع</div><div>التاريخ</div></div>`;

/** Footer line of the rep-day report (pdf-render puts it in every page's footer with the page number). */
export const repDayFooter = (generatedAt: Date) => `Elite Skin · تقرير يوم المندوب · تاريخ الإنشاء ${arStamp(generatedAt)}`;
export const rangeFooter = (generatedAt: Date) => `Elite Skin · تقرير الزيارات · تاريخ الإنشاء ${arStamp(generatedAt)}`;

type DayVisit = RepDayReport["visits"][number];
function visitCard(v: DayVisit, i: number) {
  const scored = v.score !== null;
  const tags = [statusPill(v.status), v.planned ? `<span class="pill brand">ضمن الخطة</span>` : `<span class="pill mute">خارج الخطة</span>`,
    v.coach ? `<span class="pill brand">مرافقة: ${esc(v.coach)}</span>` : ""].join("");
  const comp = v.competitors.length ? `<div class="comp"><b>المنافس</b><ul>${v.competitors.map(c => `<li><span dir="auto">${esc(c.name)}</span>${c.company ? `<span class="q"> · ${esc(c.company)}</span>` : ""}
<span class="pill ${c.usage === "current" ? "bad" : c.usage === "considering" ? "warn" : "mute"}">${USAGE[c.usage]}</span>${c.price !== null ? ` <span class="num">${esc(sar(c.price))}</span>` : ""}${[c.offer, c.note].filter(Boolean).map(x => `<span class="q"> · ${esc(x)}</span>`).join("")}</li>`).join("")}</ul></div>` : "";
  const products = v.presented.length
    ? `<ul>${v.presented.map(p => { const r = REACT[p.reaction]; return `<li><span dir="auto">${esc(p.name)}</span>${r ? `<span class="pill ${r.tone}">${r.label}</span>` : `<span class="nil">بدون رد</span>`}</li>`; }).join("")}</ul>`
    : dash;
  const list = (xs: Array<{ name: string; quantity: number; status?: string }>) => xs.length
    ? `<ul>${xs.map(x => `<li><span dir="auto">${esc(x.name)}</span><span class="q num">× ${x.quantity}${x.status === "pending" ? " · بانتظار الاعتماد" : x.status === "rejected" ? " · مرفوضة" : ""}</span></li>`).join("")}</ul>` : dash;
  const loc: string[] = [];
  if (v.lat === null || v.lng === null) loc.push("بدون موقع GPS");
  else {
    loc.push(v.accuracy_m === null ? "دقة GPS غير معروفة" : v.accuracy_m > 100 ? `<span style="color:#7a5106">دقة GPS ضعيفة (${Math.round(v.accuracy_m)} م)</span>` : `دقة GPS ${Math.round(v.accuracy_m)} م`);
    loc.push(v.distance_m === null ? `<span class="nil">موقع العيادة غير محدد بعد</span>` : v.distance_m > 300 ? `<span style="color:#a3262d">على بعد ${esc(meters(v.distance_m))} من العيادة</span>` : `على بعد ${esc(meters(v.distance_m))} من العيادة`);
  }
  if (v.burst_clinics >= 3) loc.push(`<span style="color:#a3262d">تسجيل جماعي (${v.burst_clinics} عيادات)</span>`);
  else if (v.burst_size) loc.push(`<span style="color:#7a5106">تسجيل متتابع سريع</span>`);
  // the distance from the clinic is already in «جودة الموقع»
  const red = v.flags.filter(f => f.tone === "red" && f.code !== "far"), amber = v.flags.filter(f => f.tone === "amber" && f.code !== "no_gps" && f.code !== "weak_gps");
  const follow = v.follow_up_at ? `${esc(arDay(v.follow_up_at.slice(0, 10), { weekday: "long", day: "numeric", month: "long" }))}${v.follow_up_note ? `<div class="q">${esc(v.follow_up_note)}</div>` : ""}` : dash;
  return `<article class="visit"><div class="v-head">
<div class="v-time"><b class="num">${esc(v.hm)}</b><small>زيارة ${i + 1}</small></div>
<div class="v-who"><div class="v-doc" dir="auto">${esc(v.doctor_name)}${cls(v.classification)}</div><div class="v-clinic">${esc([v.clinic_name, v.city].filter(Boolean).join(" · ") || "—")}${v.specialty ? ` · ${esc(v.specialty)}` : ""}</div></div>
<div class="v-tags">${tags}</div>
<div class="v-score ${bandTone(v.band)}"><b class="num">${scored ? v.score : "—"}</b><span>${scored ? BAND[v.band!] : "بدون تقييم"}</span></div>
</div><div class="v-body"><div class="fields">
<div class="f"><label>المنتجات المعروضة وردّ الطبيب</label><div class="val">${products}</div></div>
<div class="f"><label>العينات</label><div class="val">${list(v.sampleItems)}</div></div>
<div class="f"><label>الطلبات</label><div class="val">${list(v.orderItems)}</div></div>
<div class="f"><label>عرض البروشور</label><div class="val">${v.detail_sec ? esc(duration(v.detail_sec)) : dash}</div></div>
<div class="f"><label>المتابعة</label><div class="val">${follow}</div></div>
<div class="f"><label>جودة الموقع</label><div class="val">${loc.join("<br>")}</div></div>
</div>
${comp}
${v.notes.trim() ? `<div class="notes"><b>ملاحظات المندوب</b>${esc(v.notes.trim())}</div>` : ""}
${red.length ? `<div class="flags">${red.map(f => esc(f.label)).join(" · ")}</div>` : ""}
${amber.length ? `<div class="flags amber">${amber.map(f => esc(f.label)).join(" · ")}</div>` : ""}
</div></article>`;
}

function plannedRows(xs: RepDayReport["planned"], withState: boolean) {
  return `<div class="rows">${xs.map(p => `<div class="row"><div class="grow"><span dir="auto">${esc(p.doctor_name)}</span>${cls(p.classification)}<div class="sub">${esc([p.clinic_name, p.city].filter(Boolean).join(" · ") || "—")}</div></div>
${withState ? (p.visited ? `<span class="pill ok">زاره اليوم</span>` : p.done_week ? `<span class="pill mute">زاره في يوم آخر من الأسبوع</span>` : `<span class="pill bad">لم يُزر</span>`) : ""}</div>`).join("")}</div>`;
}
function officeTable(rows: RepDayReport["office"]) {
  return `<table><thead><tr><th>النوع</th><th>من — إلى</th><th class="c">المدة</th><th>ملاحظة</th></tr></thead><tbody>${rows.map(o => `<tr><td>${esc(OFFICE_KINDS[o.kind]?.label || o.kind)}</td>
<td class="num">${o.from_time && o.to_time ? `${esc(o.from_time)} — ${esc(o.to_time)}` : "—"}</td><td class="c"><span class="num">${o.minutes}</span> د</td><td>${esc(o.note) || dash}</td></tr>`).join("")}</tbody></table>`;
}

/** One rep, one day: summary, a card per visit, planned doctors not visited, office time, the manager's sign-off. */
export function repDayHtml(d: RepDayReport, a: ReportAssets, generatedAt = new Date()) {
  const k = d.kpi, adh = d.adherence;
  const head = header(a, "تقرير الزيارات اليومي", [`<b>${esc(d.rep.name)}</b>`, esc(arDay(d.day))], generatedAt);
  const officeMin = d.office.reduce((s, o) => s + o.minutes, 0);
  const office = d.office.length ? `<h2>العمل المكتبي <span class="count">${officeMin} دقيقة</span></h2>${officeTable(d.office)}` : "";
  if (!d.visits.length) {
    const why = d.leave ? "المندوب في إجازة معتمدة في هذا اليوم." : d.planned.length ? `كان في خطة اليوم ${d.planned.length} ${d.planned.length === 1 ? "طبيب" : "أطباء"}.` : "لا توجد خطة لهذا اليوم.";
    return shell(`تقرير يوم ${d.day} - ${d.rep.name}`, a, `${head}
<h2>ملخص اليوم</h2><div class="empty"><div class="t">لم تُسجَّل أي زيارة في هذا اليوم</div><div class="s">${esc(why)}</div></div>
${d.planned.length ? `<h2>الأطباء في خطة اليوم <span class="count">${d.planned.length}</span></h2>${plannedRows(d.planned, true)}` : ""}
${office}${signature}`);
  }
  const done = k.visits, scored = d.bands.excellent + d.bands.good + d.bands.weak;
  const kpis = `<div class="kpis">
${kpi(`<span class="num">${done}</span><small>زيارة</small>`, "الزيارات المنجزة", adh.planned ? `من الخطة ${adh.done} من ${adh.planned} · التزام ${pct(adh.done, adh.planned)}%` : "لا توجد خطة لهذا اليوم", adh.planned ? pct(adh.done, adh.planned) : undefined)}
${kpi(d.first ? `<span class="num">${esc(d.first)}</span><small>—</small><span class="num">${esc(d.last!)}</span>` : "—", "أول وآخر زيارة", d.first && d.last ? (() => { const [h1, m1] = d.first.split(":").map(Number), [h2, m2] = d.last.split(":").map(Number); const m = h2 * 60 + m2 - h1 * 60 - m1; return m > 0 ? `مدة الميدان ${Math.floor(m / 60)} س ${m % 60} د` : "زيارة واحدة"; })() : "")}
${kpi(scored ? `<span class="num">${k.avgQuality}<small>/100</small></span>` : "—", "متوسط جودة الزيارة", scored ? `ممتازة ${d.bands.excellent} · جيدة ${d.bands.good} · ضعيفة ${d.bands.weak}` : "", scored ? k.avgQuality : undefined)}
${kpi((["A", "B", "C"] as const).map(c => `<span class="cpair">${cls(c)}<span class="num">${d.classes[c]}</span></span>`).join(""), "الأطباء حسب التصنيف", `${k.doctors} طبيب في ${k.clinics} عيادة${d.classes.other ? ` · ${d.classes.other} بدون تصنيف` : ""}`)}
${kpi(`<span class="num">${d.sampleUnits}</span><small>عينة</small>`, "العينات المسلّمة", d.sampleUnits ? `في ${d.visits.filter(v => v.sampleItems.length).length} زيارة` : "")}
${kpi(`<span class="num">${k.orders}</span><small>طلب</small>`, "الطلبات", k.orders ? `${d.visits.reduce((s, v) => s + v.orderItems.reduce((x, o) => x + o.quantity, 0), 0)} وحدة` : "")}
${kpi(`<span class="num">${k.followups}</span><small>متابعة</small>`, "متابعات محددة", k.presented ? `${k.presented} عرض منتج · اهتمام ${k.positivePct}%` : "")}
${kpi(`<span class="num">${k.postponed}</span><small>مؤجلة</small> <span class="num">${k.cancelled}</span><small>ملغاة</small>`, "زيارات لم تكتمل", k.redFlags ? `<span style="color:#a3262d">${k.redFlags} زيارة تحتاج إلى مراجعة</span>` : "لا توجد تنبيهات مهمة")}
</div>`;
  const missed = d.missed.length ? `<h2>أطباء في الخطة لم تتم زيارتهم اليوم <span class="count">${d.missed.length}</span></h2>${plannedRows(d.missed, true)}` : "";
  return shell(`تقرير يوم ${d.day} - ${d.rep.name}`, a, `${head}
<h2>ملخص اليوم</h2>${kpis}
${missed}
<h2>تفاصيل الزيارات <span class="count">${d.visits.length}</span></h2>
${d.visits.map(visitCard).join("\n")}
${office}
<div class="note">جودة الزيارة من 100: الموقع 25 · المحتوى 45 (منتجات، ملاحظات، عرض البروشور) · النتيجة 15 (عينات، متابعة) · الخطة 15. ممتازة من 75، جيدة من 50.</div>
${signature}`);
}

/** Several days or the whole team: the summary report, with every visit listed. */
export function rangeHtml(d: RangeReport, a: ReportAssets, generatedAt = new Date()) {
  const k = d.kpi, planned = d.adherence.reduce((s, x) => s + x.planned, 0), done = d.adherence.reduce((s, x) => s + x.done, 0);
  const period = d.from === d.to ? arDay(d.from) : `${arDay(d.from, { day: "numeric", month: "long" })} — ${arDay(d.to, { day: "numeric", month: "long", year: "numeric" })}`;
  const head = header(a, "تقرير الزيارات", [`<b>${esc(d.repName || "كل الفريق")}</b>`, esc(period)], generatedAt);
  const flagged = d.visits.filter(v => v.flags.some(f => f.tone === "red"));
  const scored = d.bands.excellent + d.bands.good + d.bands.weak;
  const insights: string[] = [];
  if (k.bursts) insights.push(`${k.bursts} زيارة سُجّلت بشكل جماعي من المكان نفسه لعيادات مختلفة — تحتاج إلى مراجعة.`);
  if (planned && done / planned < 0.7) insights.push(`الالتزام بالخطة ${pct(done, planned)}% فقط — أقل من المستهدف 70%.`);
  if (d.products[0]) insights.push(`أكثر منتج عُرض: ${d.products[0].name} (${d.products[0].total} مرة · اهتمام ${d.products[0].positivePct}%).`);
  const best = d.reps[0]; if (best && d.reps.length > 1) insights.push(`أعلى جودة زيارات: ${best.rep_name} (${best.avgQuality}/100).`);
  if (k.detailMin === 0 && k.visits) insights.push("لم يُسجَّل عرض بروشورات من صفحة المنتجات في هذه الفترة.");
  const maxDay = Math.max(1, ...d.days.map(x => x.visits)), n = d.days.length, W = Math.max(18, 640 / Math.max(n, 1)), VW = n * W, bw = Math.min(26, W * 0.58);
  const chart = n > 1 ? `<h2>الزيارات يوم بيوم</h2><div class="panel"><svg viewBox="0 -16 ${VW} 150" style="width:100%;height:auto;display:block">${d.days.map((x, i) => {
    const h = x.visits / maxDay * 92, cx = VW - i * W - W / 2; // RTL: the first day on the right
    return `<rect x="${cx - bw / 2}" y="${100 - h}" width="${bw}" height="${Math.max(h, 1)}" rx="3" fill="${x.avgQuality >= 75 ? "#10484f" : x.avgQuality >= 50 ? "#4f8f95" : "#9fb9bb"}"/><text x="${cx}" y="${94 - h}" text-anchor="middle" font-size="10" font-weight="600" fill="#10484f">${x.visits}</text><text x="${cx}" y="116" text-anchor="middle" font-size="${W < 40 ? 8 : 9}" fill="#6b7a7c">${esc(arDay(x.day, W < 40 ? { day: "numeric" } : { day: "numeric", month: "short" }))}</text><text x="${cx}" y="129" text-anchor="middle" font-size="8" fill="#97a4a6">${x.avgQuality}</text>`;
  }).join("")}</svg><div class="legend">لون العمود = متوسط جودة اليوم (الرقم الصغير تحت التاريخ)</div></div>` : "";
  const sorted = [...d.visits].sort((x, y) => x.visited_at < y.visited_at ? -1 : 1);
  return shell(`تقرير الزيارات ${d.from} - ${d.to}`, a, `${head}
<h2>الصورة العامة</h2><div class="kpis">
${kpi(`<span class="num">${k.visits}</span>`, "الزيارات المنجزة", `${k.doctors} طبيب · ${k.clinics} عيادة`)}
${kpi(scored ? `<span class="num">${k.avgQuality}<small>/100</small></span>` : "—", "متوسط جودة الزيارة", `ممتازة ${d.bands.excellent} · جيدة ${d.bands.good} · ضعيفة ${d.bands.weak}`, scored ? k.avgQuality : undefined)}
${kpi(planned ? `<span class="num">${pct(done, planned)}<small>%</small></span>` : "—", "الالتزام بالخطة", planned ? `<span class="num">${done}/${planned}</span> زيارة مخططة` : "لا توجد خطط", planned ? pct(done, planned) : undefined)}
${kpi(`<span class="num">${k.redFlags}</span>`, "تنبيهات مهمة", k.redFlags ? "زيارات تحتاج إلى مراجعة" : "لا توجد تنبيهات")}
${kpi(`<span class="num">${k.positivePct}<small>%</small></span>`, "اهتمام بالمنتجات", `${k.presented} عرض منتج`)}
${kpi(`<span class="num">${k.detailMin}</span><small>د</small>`, "عرض البروشورات")}
${kpi(`<span class="num">${k.samples}</span>`, "عينات", `${k.orders} طلب · ${k.followups} متابعة`)}
${kpi(`<span class="num">${k.postponed}</span><small>مؤجلة</small> <span class="num">${k.cancelled}</span><small>ملغاة</small>`, "زيارات لم تكتمل", `${k.plannedPct}% من الزيارات ضمن الخطة`)}
</div>
${insights.length ? `<h2>أهم الملاحظات</h2><div class="panel"><ul class="insights">${insights.map(x => `<li>${esc(x)}</li>`).join("")}</ul></div>` : ""}
${scored ? `<h2>جودة الزيارات</h2><div class="stack"><i style="width:${pct(d.bands.excellent, scored)}%;background:${OK}"></i><i style="width:${pct(d.bands.good, scored)}%;background:${WARN}"></i><i style="width:${pct(d.bands.weak, scored)}%;background:${BAD}"></i></div>
<div class="legend"><span><i style="background:${OK}"></i>ممتازة ${d.bands.excellent}</span><span><i style="background:${WARN}"></i>جيدة ${d.bands.good}</span><span><i style="background:${BAD}"></i>ضعيفة ${d.bands.weak}</span></div>` : ""}
${chart}
${d.reps.length ? `<h2>أداء المناديب</h2><table><thead><tr><th>المندوب</th><th class="c">زيارات</th><th class="c">أطباء</th><th class="c">الجودة</th><th class="c">الالتزام بالخطة</th><th class="c">اهتمام بالمنتجات</th><th class="c">عرض</th><th class="c">تنبيهات</th></tr></thead><tbody>
${d.reps.map(r => { const x = d.adherence.find(y => y.rep_id === r.rep_id); return `<tr><td><b style="font-weight:600">${esc(r.rep_name)}</b></td><td class="c num">${r.visits}</td><td class="c num">${r.doctors}</td><td class="c"><span class="pill ${r.avgQuality >= 75 ? "ok" : r.avgQuality >= 50 ? "warn" : "bad"} num">${r.avgQuality}</span></td><td class="c">${x?.planned ? `<span class="num">${pct(x.done, x.planned)}%</span> <span class="sub num">(${x.done}/${x.planned})</span>` : dash}</td><td class="c num">${r.positivePct}%</td><td class="c">${r.detailMin} د</td><td class="c num" style="${r.redFlags ? "color:#a3262d;font-weight:600" : ""}">${r.redFlags || "—"}</td></tr>`; }).join("")}
</tbody></table>` : ""}
${d.products.length ? `<h2>المنتجات وردود فعل الأطباء</h2><table><thead><tr><th>المنتج</th><th class="c">مرات العرض</th><th style="width:42%">ردود الفعل</th><th class="c">اهتمام</th></tr></thead><tbody>
${d.products.map(p => `<tr><td dir="auto" style="text-align:right">${esc(p.name)}</td><td class="c num">${p.total}</td><td style="vertical-align:middle"><div class="stack" style="height:7px"><i style="width:${p.interested / p.total * 100}%;background:${OK}"></i><i style="width:${p.neutral / p.total * 100}%;background:${NEUTRAL}"></i><i style="width:${p.other / p.total * 100}%;background:${BAD}"></i></div></td><td class="c num">${p.positivePct}%</td></tr>`).join("")}
</tbody></table><div class="legend"><span><i style="background:${OK}"></i>مهتم</span><span><i style="background:${NEUTRAL}"></i>محايد</span><span><i style="background:${BAD}"></i>غير مهتم / بدون رد</span></div>` : ""}
${flagged.length ? `<h2>زيارات تحتاج إلى مراجعة <span class="count">${flagged.length}</span></h2><table><thead><tr><th style="width:17%">التاريخ</th><th style="width:16%">المندوب</th><th>الطبيب / العيادة</th><th style="width:38%">السبب</th></tr></thead><tbody>
${flagged.map(v => `<tr><td><span class="num">${esc(v.hm)}</span> · ${esc(arDay(v.day, { day: "numeric", month: "short" }))}</td><td>${esc(v.rep_name)}</td><td dir="auto" style="text-align:right">${esc(v.doctor_name)}<div class="sub">${esc(v.clinic_name)}</div></td><td style="color:#a3262d">${v.flags.filter(f => f.tone === "red").map(f => esc(f.label)).join(" · ")}</td></tr>`).join("")}
</tbody></table>` : ""}
<h2>تفاصيل الزيارات <span class="count">${d.visits.length}</span></h2>
${sorted.length ? `<table><thead><tr><th style="width:15%">التاريخ</th>${d.repName ? "" : `<th style="width:13%">المندوب</th>`}<th>الطبيب / العيادة</th><th class="c" style="width:11%">الحالة</th><th style="width:28%">المنتجات وردّ الطبيب</th><th class="c" style="width:10%">الجودة</th></tr></thead><tbody>
${sorted.map(v => `<tr><td><span class="num">${esc(v.hm)}</span> · ${esc(arDay(v.day, { day: "numeric", month: "short" }))}</td>${d.repName ? "" : `<td>${esc(v.rep_name)}</td>`}<td dir="auto" style="text-align:right">${esc(v.doctor_name)}${cls(v.classification)}<div class="sub">${esc([v.clinic_name, v.city].filter(Boolean).join(" · "))}</div></td><td class="c">${statusPill(v.status)}</td>
<td>${v.presented.length ? v.presented.map(p => `<span dir="auto">${esc(p.name)}</span> <span class="sub">(${REACT[p.reaction]?.label || "بدون رد"})</span>`).join("، ") : dash}</td><td class="c">${v.score !== null ? `<span class="pill ${bandTone(v.band)}"><span class="num">${v.score}</span> · ${BAND[v.band!]}</span>` : dash}</td></tr>`).join("")}
</tbody></table>` : `<div class="empty"><div class="t">لا توجد زيارات في هذه الفترة</div></div>`}
<div class="note">جودة الزيارة من 100: الموقع 25 · المحتوى 45 (منتجات، ملاحظات، عرض البروشور) · النتيجة 15 (عينات، متابعة) · الخطة 15.</div>`);
}
