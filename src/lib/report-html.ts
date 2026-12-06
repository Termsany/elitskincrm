/**
 * The shared pieces of the A4 report pages rendered to PDF by lib/pdf-render (the visit reports and the monthly
 * executive report): one visual language — white page, soft neutral tints, the brand's deep teal as the one accent,
 * semantic colours only on small status pills. Pure: assets (fonts, logo) and the clock are passed in.
 */
export type ReportAssets = { fontCss: string; logo: string };

export const esc = (s: unknown) => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
const LOCALE = "ar-EG-u-nu-latn";
/** A YYYY-MM-DD day in Arabic (Gregorian, Latin digits). */
export const arDay = (d: string, o: Intl.DateTimeFormatOptions = { weekday: "long", day: "numeric", month: "long", year: "numeric" }) =>
  new Date(`${d}T12:00:00Z`).toLocaleDateString(LOCALE, { ...o, timeZone: "UTC" });
/** A moment in Riyadh time, e.g. «5 ديسمبر 2026، 11:45 م». */
export const arStamp = (t: Date) => t.toLocaleString(LOCALE, { timeZone: "Asia/Riyadh", day: "numeric", month: "long", year: "numeric", hour: "numeric", minute: "2-digit" });

/** Page, header, section titles, KPI tiles, pills, panels, row lists, tables, legends and notes. */
export const BASE_CSS = `
:root{--ink:#14262a;--soft:#3d4c4f;--muted:#6b7a7c;--faint:#97a4a6;--line:#e3e8e8;--tint:#f6f8f8;--tint2:#eef2f2;--brand:#10484f;--brand-soft:#e6f0ee;--accent:#1f9488}
*{box-sizing:border-box}
html,body{margin:0;padding:0;background:#fff}
body{font-family:'Plex Arabic',sans-serif;color:var(--ink);font-size:9.4pt;line-height:1.65;-webkit-print-color-adjust:exact;print-color-adjust:exact;font-feature-settings:"tnum" 1}
.num{font-variant-numeric:tabular-nums;direction:ltr;unicode-bidi:isolate}
.nil{color:var(--faint)}
.hd{display:flex;justify-content:space-between;align-items:flex-end;gap:16px;padding-bottom:12px;border-bottom:1px solid var(--line);position:relative}
.hd:after{content:"";position:absolute;right:0;bottom:-1px;width:38mm;height:2px;background:var(--brand)}
.eyebrow{font-size:8pt;font-weight:500;color:var(--accent);letter-spacing:.02em}
h1{margin:2px 0 4px;font-size:19pt;line-height:1.3;font-weight:700;color:var(--brand)}
.hd-meta{font-size:10.5pt;color:var(--soft)}
.hd-meta b{font-weight:600;color:var(--ink)}
.hd-meta .sep{color:var(--faint);margin:0 6px}
.hd-side{text-align:left;flex-shrink:0}
.hd-side img{height:17mm;width:auto;display:block;margin-inline-start:auto}
.gen{font-size:7.5pt;color:var(--muted);margin-top:3px}
h2{font-size:11pt;font-weight:600;color:var(--brand);margin:20px 0 9px;display:flex;align-items:center;gap:8px;break-after:avoid}
h2 .count{font-size:8.5pt;font-weight:500;color:var(--muted);background:var(--tint2);border-radius:20px;padding:0 8px}
h2:before{content:"";width:3px;height:13px;border-radius:2px;background:var(--accent)}
.kpis{display:grid;grid-template-columns:repeat(4,1fr);gap:7px}
.kpi{background:var(--tint);border-radius:9px;padding:9px 11px 8px;break-inside:avoid}
.kpi .v{font-size:16pt;font-weight:600;color:var(--brand);line-height:1.25}
.kpi .v small{font-size:8.5pt;font-weight:500;color:var(--muted);margin-inline-start:3px}
.kpi .l{font-size:8.3pt;color:var(--soft);font-weight:500}
.kpi .s{font-size:7.8pt;color:var(--muted)}
.bar{height:4px;background:#dfe6e6;border-radius:3px;margin-top:5px;overflow:hidden}
.bar i{display:block;height:100%;background:var(--accent);border-radius:3px}
.pill{display:inline-block;border-radius:20px;padding:0 8px;font-size:7.8pt;font-weight:600;line-height:1.75;white-space:nowrap}
.pill.ok{background:#e4f3ec;color:#1b6b47}.pill.warn{background:#f9efdb;color:#7a5106}.pill.bad{background:#f9e6e6;color:#a3262d}.pill.mute{background:var(--tint2);color:var(--soft)}.pill.brand{background:var(--brand-soft);color:var(--brand)}
.panel{background:var(--tint);border-radius:10px;padding:10px 13px;break-inside:avoid}
.rows{border:1px solid var(--line);border-radius:10px;overflow:hidden}
.row{display:flex;align-items:center;gap:10px;padding:6px 12px;border-top:1px solid var(--line);break-inside:avoid}
.row:first-child{border-top:0}
.row .grow{flex:1;min-width:0}
.row .sub{color:var(--muted);font-size:8.3pt}
.empty{text-align:center;padding:26px 20px;background:var(--tint);border-radius:12px;break-inside:avoid}
.empty .t{font-size:13pt;font-weight:600;color:var(--brand)}
.empty .s{color:var(--muted);font-size:9pt;margin-top:3px}
table{width:100%;border-collapse:separate;border-spacing:0;font-size:8.6pt}
thead th{background:var(--tint2);color:var(--soft);font-weight:600;font-size:7.9pt;text-align:right;padding:5px 7px;border-bottom:1px solid var(--line)}
thead th:first-child{border-radius:0 7px 0 0}thead th:last-child{border-radius:7px 0 0 0}
tbody td{padding:5px 7px;border-bottom:1px solid var(--line);vertical-align:top}
tbody tr{break-inside:avoid}
td .sub{color:var(--muted);font-size:7.9pt}
.c{text-align:center}
.insights{margin:0;padding:0 16px 0 0;font-size:9pt;color:var(--soft)}
.insights li{margin:2px 0}
.stack{display:flex;height:9px;border-radius:5px;overflow:hidden;background:var(--tint2)}
.stack i{display:block;height:100%}
.legend{display:flex;gap:14px;font-size:8.2pt;color:var(--soft);margin-top:6px}
.legend i{display:inline-block;width:8px;height:8px;border-radius:2px;margin-inline-end:4px;vertical-align:0}
.note{font-size:7.8pt;color:var(--muted);margin-top:16px}
`;
/** Status colours for marks (bars, stacks); text keeps the ink colours. */
export const OK = "#3a9d72", WARN = "#e0a43a", BAD = "#d65a5f", NEUTRAL = "#b7c2c3";
export const dash = `<span class="nil">—</span>`;

/** A whole page: the shared CSS, then the report's own rules. */
export function shell(title: string, a: ReportAssets, body: string, css = "") {
  return `<!doctype html><html lang="ar" dir="rtl"><head><meta charset="utf-8"><title>${esc(title)}</title><style>${a.fontCss}\n${BASE_CSS}${css}</style></head><body>${body}</body></html>`;
}
/** The header band: eyebrow, title, a meta line (pre-escaped parts joined by «·»), and the logo with the generation time. */
export function header(a: ReportAssets, title: string, meta: string[], generatedAt: Date) {
  return `<header class="hd"><div><div class="eyebrow">Elite Skin · الميدان</div><h1>${esc(title)}</h1>
<div class="hd-meta">${meta.map((m, i) => (i ? `<span class="sep">·</span>` : "") + m).join("")}</div></div>
<div class="hd-side"><img src="${a.logo}" alt="Elite Skin"><div class="gen">أُنشئ ${esc(arStamp(generatedAt))}</div></div></header>`;
}
/** A KPI tile: label, value (pre-escaped HTML), an optional line under it and an optional 0–100 bar. */
export const kpi = (v: string, l: string, s = "", bar?: number) =>
  `<div class="kpi"><div class="l">${l}</div><div class="v">${v}</div>${s ? `<div class="s">${s}</div>` : ""}${bar !== undefined ? `<div class="bar"><i style="width:${Math.max(0, Math.min(100, bar))}%"></i></div>` : ""}</div>`;
