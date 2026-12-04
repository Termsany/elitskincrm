"use client";
import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import Link from "next/link";
import { Icon } from "@/components/Icon";
import { useToast } from "@/components/Toast";
import { useUndo } from "@/components/UndoToast";
import { healthScore, startActions, type Action, type ActionIn, type HealthIn } from "@/lib/dash-health";

const STYLE = `
@keyframes dp-draw{from{stroke-dashoffset:100}to{stroke-dashoffset:0}}
@keyframes dp-pulse{0%,100%{box-shadow:0 0 0 0 var(--c)}50%{box-shadow:0 0 0 8px transparent}}
@keyframes dp-pop{0%{transform:scale(.6);opacity:0}70%{transform:scale(1.12)}100%{transform:scale(1);opacity:1}}
@keyframes dp-spark{0%{transform:scale(0) translate(0,0);opacity:1}100%{transform:scale(1) translate(var(--x),var(--y));opacity:0}}
.dp-spark-line{stroke-dasharray:100;animation:dp-draw 1.2s ease both}
.dp-cta{transition:transform .2s cubic-bezier(.2,.8,.2,1),box-shadow .2s}.dp-cta:hover{transform:translateY(-2px)}.dp-cta:active{transform:scale(.96)}
.dp-first{animation:dp-pulse 2.2s ease-in-out infinite}
.dp-fab-item{animation:dp-pop .35s cubic-bezier(.2,.8,.2,1) both}
@media (prefers-reduced-motion:reduce){.dp-spark-line,.dp-first,.dp-fab-item{animation:none}.dp-cta{transition:none}}
`;


/** Small sparkline (fixed size, thin line, dotted points). Newest value on the left (RTL reading order). */
export function Spark({ data, w = 96, h = 38, muted = false }: { data: number[]; w?: number; h?: number; muted?: boolean; color?: string }) {
  if (data.length < 2) return null;
  const d = data.slice(-10), max = Math.max(...d), min = Math.min(...d), span = max - min || 1, pad = 4;
  const pts = d.map((v, i) => [w - pad - i / (d.length - 1) * (w - pad * 2), pad + (1 - (v - min) / span) * (h - pad * 2)] as const);
  const line = pts.map(([x, y], i) => `${i ? "L" : "M"}${x.toFixed(1)},${y.toFixed(1)}`).join(" ");
  const c = muted ? "var(--border-strong)" : "var(--accent-strong)";
  return <svg width={w} height={h} viewBox={`0 0 ${w} ${h}`} className="shrink-0 overflow-visible" aria-hidden>
    <path d={line} fill="none" stroke={c} strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
    {pts.map(([x, y], i) => (i === 0 || i === pts.length - 1 || i % 3 === 0) && <circle key={i} cx={x} cy={y} r={i === pts.length - 1 ? 2.8 : 2.2} fill={i === pts.length - 1 ? c : "var(--surface)"} stroke={c} strokeWidth="1.4" />)}
  </svg>;
}

/** "● label: +12%" line; the value keeps its sign on the correct side in RTL. */
export function Delta({ label, value, tone = "up" }: { label: string; value?: string; tone?: "up" | "down" | "flat" }) {
  return <span className="es-delta" data-tone={tone}>{label}{value !== undefined && <>: <b dir="ltr">{value}</b></>}</span>;
}

/** Thin arc gauge with the work-health score; three sub-scores below it, each jumping to its panel. */
export function HealthHero({ h, className = "", center = false }: { h: HealthIn; className?: string; center?: boolean }) {
  const r = healthScore(h); const pct = Math.max(0, Math.min(100, r.score ?? 0));
  const anchor: Record<string, string> = { sales: "#dash-money", visits: "#dash-visits", quality: "#dash-visits" };
  const R = 92, arc = `M ${110 + R} 104 A ${R} ${R} 0 0 0 ${110 - R} 104`; // starts on the right (RTL)
  return <section className={`es-card dz-in flex flex-col ${className}`} aria-label="صحة العمل" style={{ "--d": "120ms" } as React.CSSProperties}>
    <style>{STYLE}</style>
    {center ? <div className="text-center"><h2 className="cc-ctitle">صحة العمل</h2><div className="es-card-sub mt-0.5">{r.note}</div></div>
      : <div className="flex items-start justify-between gap-2"><div><h2 className="es-card-title">صحة العمل</h2><div className="es-card-sub mt-0.5">{r.note}</div></div><a href="#dash-visits" className="es-iconbtn es-iconbtn-sm" aria-label="تفاصيل صحة العمل"><Icon name="dots" size={18} /></a></div>}
    <div className="relative mx-auto mt-3 w-full max-w-[260px]">
      <svg viewBox="0 0 220 112" className="w-full overflow-visible" aria-hidden>
        <defs><linearGradient id="dp-arc" x1="1" y1="0" x2="0" y2="0"><stop offset="0" stopColor="var(--accent)" stopOpacity=".25" /><stop offset="1" stopColor="var(--accent-strong)" /></linearGradient></defs>
        <path d={arc} fill="none" stroke="var(--surface-3)" strokeWidth="2" strokeLinecap="round" />
        {pct > 0 && <path d={arc} pathLength={100} fill="none" stroke="url(#dp-arc)" strokeWidth="9" strokeLinecap="round" strokeDasharray={`${pct} 200`} style={{ transition: "stroke-dasharray .6s cubic-bezier(.2,.8,.2,1)" }} />}
      </svg>
      <div className="absolute inset-x-0 bottom-0 flex flex-col items-center leading-none">
        <Delta label={r.headline} />
        <div className="mt-2 flex items-baseline" dir="ltr"><span className="es-num es-num-md">{r.score === null ? "—" : r.score}</span><span className="es-unit">/100</span></div>
      </div>
    </div>
    {r.chips.length > 0 && <div className="mt-5 grid gap-2" style={{ gridTemplateColumns: `repeat(${r.chips.length}, minmax(0,1fr))` }}>{r.chips.map(c => <a key={c.key} href={anchor[c.key]} className="dp-cta rounded-2xl bg-[var(--surface-2)] px-3 py-2.5 transition hover:bg-[var(--surface-3)]">
      <span className="es-delta" data-tone={c.score >= 70 ? "up" : c.score >= 45 ? "flat" : "down"}><span className="truncate">{c.label}</span></span>
      <div className="mt-1 flex items-baseline" dir="ltr"><span className="text-[22px] font-light tabular-nums text-[var(--ink)]">{c.value}</span><span className="es-unit">%</span></div>
    </a>)}</div>}
  </section>;
}

const TONE = {
  red: { bg: "from-white to-white", ring: "border-[var(--border)]", bar: "#c25550", chip: "bg-red-50 text-red-700", btn: "bg-[var(--navy)]", icon: "wallet" },
  amber: { bg: "from-white to-white", ring: "border-[var(--border)]", bar: "#d39a3c", chip: "bg-amber-50 text-amber-800", btn: "bg-[var(--navy)]", icon: "plans" },
  blue: { bg: "from-white to-white", ring: "border-[var(--border)]", bar: "#5b9bd5", chip: "bg-sky-50 text-sky-700", btn: "bg-[var(--navy)]", icon: "check" },
} as const;

/** "ابدأ من هنا": the top actions (real data), each with one big colored button. */
export function StartHere({ input, today, onDone }: { input: ActionIn; today: string; onDone: () => void }) {
  const toast = useToast(); const undo = useUndo();
  const [snoozed, setSnoozed] = useState<string[]>([]); const [busy, setBusy] = useState(""); const [burst, setBurst] = useState("");
  useEffect(() => { fetch("/api/me/dash-snooze", { cache: "no-store" }).then(r => r.ok ? r.json() : null).then(j => j && setSnoozed(j.ids || [])).catch(() => {}); }, [today]);
  const all = startActions(input); const list = all.filter(a => !snoozed.includes(a.id));
  const save = (ids: string[]) => { setSnoozed(ids); void fetch("/api/me/dash-snooze", { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ ids }) }).catch(() => {}); };
  const snooze = (id: string) => { const prev = snoozed; save([...snoozed, id]); undo({ text: "أُجّل لبقية اليوم", undo: () => save(prev) }); };
  async function run(a: Action) {
    if (a.run !== "remind") return;
    setBusy(a.id);
    const r = await fetch("/api/plans/remind", { method: "POST" }); const j = await r.json().catch(() => null); setBusy("");
    if (!r.ok) { toast(j?.error || "تعذر إرسال التذكير", "error"); return; }
    setBurst(a.id); setTimeout(() => setBurst(""), 1200);
    toast(j.sent.length ? `أُرسل تذكير إلى ${j.sent.join("، ")}` : j.missing.length ? "أُرسل لهم تذكير اليوم مسبقًا" : "أرسل جميع المناديب خططهم ✓", "success");
    onDone();
  }
  if (!list.length) return <div className="flex items-center gap-2 rounded-[20px] bg-[var(--surface)] px-4 py-3 text-sm font-medium text-[var(--ink-soft)]"><span className="es-delta" aria-hidden />{all.length ? "أجّلت جميع المقترحات اليوم" : "لا يوجد ما ينتظرك — كل شيء يسير جيدًا"}{all.length > 0 && <button type="button" className="mr-auto text-xs underline" onClick={() => save([])}>استعادتها</button>}</div>;
  return <section aria-label="ابدأ من هنا">
    <div className="mb-3 flex items-end justify-between px-1"><div><h2 className="text-[17px] font-semibold text-[var(--ink)]">ابدأ من هنا</h2><p className="text-[12px] text-[var(--muted)]">أهم {list.length === 1 ? "إجراء" : `${list.length} إجراءات`} لتحريك العمل الآن</p></div>{snoozed.length > 0 && <span className="rounded-full bg-[var(--surface)] px-2.5 py-1 text-[11px] font-medium text-[var(--muted)]">{snoozed.length} مؤجلة</span>}</div>
    <div className={`grid gap-3 ${list.length >= 3 ? "lg:grid-cols-3" : list.length === 2 ? "sm:grid-cols-2" : ""}`}>{list.map((a, i) => { const t = TONE[a.tone]; const body = <>{a.cta}<span aria-hidden>‹</span></>; const cls = `dp-cta flex-1 ${list.length === 1 ? "sm:flex-none sm:min-w-[220px]" : ""} ${i === 0 ? "es-btn-accent" : "es-btn-soft"}`;
      return <div key={a.id} className={`es-card relative flex flex-col overflow-hidden ${i === 0 ? "es-hero" : ""}`}>
        <div className="flex items-start gap-3"><span className="es-iconbtn" style={{ color: t.bar }}><Icon name={a.icon} size={20} /></span>
          <div className="min-w-0 flex-1"><div className="text-[15px] font-semibold leading-6 text-[var(--ink)]">{a.title}</div><div className="mt-0.5 text-[12px] leading-5 text-[var(--muted)]">{a.sub}</div></div></div>
        <div className="mt-auto flex items-center gap-2 pt-4">
          {a.run ? <button type="button" disabled={busy === a.id} onClick={() => void run(a)} className={`${cls} disabled:opacity-60`}>{busy === a.id ? "جارٍ الإرسال…" : body}</button>
            : <Link href={a.href || "/"} className={cls}>{body}</Link>}
          <button type="button" onClick={() => snooze(a.id)} className="es-btn-soft px-3 text-[13px] text-[var(--muted)]">لاحقًا</button>
        </div>
        {burst === a.id && <div className="pointer-events-none absolute inset-0 flex items-center justify-center" aria-hidden>{[...Array(10)].map((_, j) => <i key={j} className="absolute h-2 w-2 rounded-full" style={{ background: ["#1aa865", "#e9a23b", "#3b82f6", "#d64545", "#8b5cf6"][j % 5], ["--x" as string]: `${Math.cos(j * 0.63) * 90}px`, ["--y" as string]: `${Math.sin(j * 0.63) * 60}px`, animation: "dp-spark .9s ease-out forwards" }} />)}</div>}
      </div>; })}</div>
  </section>;
}

/** Floating "+" with four colored shortcuts (portal: the page wrapper animates with a transform, which breaks fixed children). */
export function QuickFab({ mgr = false, rep = false }: { mgr?: boolean; rep?: boolean }) {
  const [open, setOpen] = useState(false); const [mounted, setMounted] = useState(false);
  useEffect(() => { setMounted(true); }, []);
  if (!mounted) return null;
  const items: Array<[string, string, string, string]> = rep
    ? [["/visits/new", "تسجيل زيارة", "#33b3a6", "visits"], ["/plans", "خطتي", "#e9a23b", "plans"], ["/work", "مهامي", "#3b82f6", "check"], ["/my/office-time", "وقت مكتبي", "#c9a24a", "clock"], ["/requests", "طلب جديد", "#8b5cf6", "send"]]
    : mgr
    ? [["/plans", "خطة", "#e9a23b", "plans"], ["/tasks", "مهمة", "#3b82f6", "check"], ["/admin/reports", "تقرير", "#1aa865", "reports"], ["/doctors", "الأطباء", "#8b5cf6", "doctors"]]
    : [["/plans", "خطة", "#e9a23b", "plans"], ["/tasks", "مهمة", "#3b82f6", "check"], ["/library?view=signreq", "توقيع", "#8b5cf6", "signature"], ["/admin/reports", "تقرير", "#1aa865", "reports"]];
  return createPortal(<div dir="rtl" className="es-quickfab fixed bottom-[96px] left-4 z-[55] flex flex-col-reverse items-start gap-2 lg:hidden">
    <button type="button" aria-label="إجراءات سريعة" aria-expanded={open} onClick={() => setOpen(o => !o)} className="dp-cta flex h-14 w-14 items-center justify-center rounded-[18px] bg-[var(--navy)] text-3xl font-light leading-none text-white shadow-[0_14px_30px_-12px_rgba(16,40,44,.55)] lg:hidden"><span style={{ transform: open ? "rotate(45deg)" : "none", transition: "transform .25s" }}>＋</span></button>
    {open && items.map(([href, label, c, ic], i) => <Link key={href} href={href} onClick={() => setOpen(false)} className="dp-fab-item flex items-center gap-2 rounded-[16px] bg-[var(--surface)] py-1.5 pl-4 pr-1.5 text-sm font-semibold text-[var(--ink)] shadow-lg ring-1 ring-[var(--border)]" style={{ animationDelay: `${i * 50}ms` }}><span className="flex h-9 w-9 items-center justify-center rounded-[12px] bg-[var(--surface-2)]" style={{ color: c }}><Icon name={ic} size={18} /></span>{label}</Link>)}
  </div>, document.body);
}

/** KPI tile: title + corner expand button, "● label: delta" line, big thin number with a small unit, sparkline beside it. The whole tile opens its page. */
export function KpiTile({ href, label, value, unit, delta, spark, sparkMuted, foot, delay, live, onOpen, fit = false }: { href: string; label: string; value: React.ReactNode; unit?: string; fit?: boolean; delta?: { label: string; value?: string; tone?: "up" | "down" | "flat" }; spark?: number[]; sparkMuted?: boolean; foot?: React.ReactNode; delay: number; onOpen?: () => void; live?: boolean }) {
  const cls = "es-card dz-in group flex min-h-[150px] flex-col text-right max-sm:!p-4 sm:min-h-[172px] transition-colors hover:bg-[color-mix(in_oklab,var(--surface)_70%,var(--surface-2))]";
  const inner = <>
    <div className="flex items-start justify-between gap-2">
      <h3 className="es-card-title flex items-center gap-2">{label}{live && <span className="relative flex h-2 w-2"><span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-[var(--accent)] opacity-60" /><span className="relative inline-flex h-2 w-2 rounded-full bg-[var(--accent-strong)]" /></span>}</h3>
      <span className="es-iconbtn es-iconbtn-sm hidden sm:inline-flex" aria-hidden><Icon name="expand" size={16} /></span>
      {spark && <span className="sm:hidden"><Spark data={spark} muted={sparkMuted} w={56} h={28} /></span>}
    </div>
    <div className="mt-auto pt-5">
      {delta && <Delta {...delta} />}
      <div className="mt-2 flex items-end justify-between gap-3">
        <div className="flex min-w-0 flex-wrap items-baseline"><span className={`es-num ${fit ? "es-num-fit" : ""}`}>{value}</span>{unit && <span className="es-unit">{unit}</span>}</div>
        {spark && <span className="hidden sm:block"><Spark data={spark} muted={sparkMuted} /></span>}
      </div>
      {foot && <div className="mt-2 truncate text-[11.5px] text-[var(--muted)]">{foot}</div>}
    </div></>;
  return onOpen ? <button type="button" onClick={onOpen} className={cls} style={{ "--d": `${delay}ms` } as React.CSSProperties}>{inner}</button>
    : <Link href={href} className={cls} style={{ "--d": `${delay}ms` } as React.CSSProperties}>{inner}</Link>;
}

/** Option C KPI card: centred title, big thin number at the bottom on one side, a short label/value breakdown on the other. */
export function CCard({ title, big, unit, rows, href, onOpen, id, small = false, delay = 0 }: { title: string; big: React.ReactNode; unit: string; rows: Array<[string, React.ReactNode]>; href?: string; onOpen?: () => void; id?: string; small?: boolean; delay?: number }) {
  const cls = "es-cc-card dz-in flex min-h-[156px] sm:min-h-[196px] scroll-mt-24 flex-col rounded-[26px] bg-[var(--surface)] p-5 text-right transition-colors hover:bg-[var(--field)] sm:p-6";
  const inner = <>
    <h3 className="cc-ctitle">{title}</h3>
    <div className="mt-auto flex items-end justify-between gap-4 pt-6">
      <div className="min-w-0"><div className={`cc-big ${small ? "!text-[34px]" : ""}`}>{big}</div><div className="mt-2 text-[12px] text-[var(--muted)]">{unit}</div></div>
      {rows.length > 0 && <dl className="cc-rows min-w-[112px] shrink-0">{rows.map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}</dl>}
    </div></>;
  const st = { "--d": `${delay}ms` } as React.CSSProperties;
  return onOpen ? <button type="button" id={id} onClick={onOpen} className={cls} style={st}>{inner}</button> : <Link id={id} href={href || "#"} className={cls} style={st}>{inner}</Link>;
}

/** Soft area sparkline (blue → lilac); newest value on the left. */
export function SoftArea({ data, h = 64 }: { data: number[]; h?: number }) {
  if (data.length < 2) return <div style={{ height: h }} />;
  const max = Math.max(1, ...data), n = data.length;
  const pts = data.map((v, i) => [100 - i / (n - 1) * 100, 4 + (1 - v / max) * (h - 8)] as const);
  const line = pts.map(([x, y], i) => `${i ? "L" : "M"}${x.toFixed(2)},${y.toFixed(2)}`).join(" ");
  return <svg viewBox={`0 0 100 ${h}`} preserveAspectRatio="none" className="w-full" style={{ height: h }} aria-hidden>
    <defs>
      <linearGradient id="cc-area-f" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="#9db3fb" stopOpacity=".35" /><stop offset="1" stopColor="#cfa3f6" stopOpacity="0" /></linearGradient>
      <linearGradient id="cc-area-s" x1="1" y1="0" x2="0" y2="0"><stop offset="0" stopColor="#6ab8ff" /><stop offset="1" stopColor="#cfa3f6" /></linearGradient>
    </defs>
    <path d={`${line} L${pts[n - 1][0]},${h} L${pts[0][0]},${h} Z`} fill="url(#cc-area-f)" />
    <path d={line} fill="none" stroke="url(#cc-area-s)" strokeWidth="2" strokeLinejoin="round" strokeLinecap="round" vectorEffect="non-scaling-stroke" />
  </svg>;
}

/** Decorative helix line drawing for the option C header (our own artwork; purely decorative). */
export function Helix({ className = "" }: { className?: string }) {
  const W = 560, H = 300, mid = H / 2, A = 70, k = 58;
  const strand = (s: number) => Array.from({ length: 57 }, (_, i) => { const x = i * 10; return `${i ? "L" : "M"}${x},${(mid + s * A * Math.sin(x / k)).toFixed(1)}`; }).join(" ");
  const rungs = Array.from({ length: 21 }, (_, i) => { const x = 8 + i * 27; const a = mid + A * Math.sin(x / k), b = mid - A * Math.sin(x / k); return { x, a, b, o: 0.25 + 0.5 * Math.abs(Math.cos(x / k)) }; });
  return <svg viewBox={`0 0 ${W} ${H}`} className={`pointer-events-none select-none ${className}`} aria-hidden>
    <defs>
      <linearGradient id="cc-hx" gradientUnits="userSpaceOnUse" x1="0" y1="0" x2={W} y2="0"><stop offset="0" stopColor="#6ab8ff" /><stop offset="1" stopColor="#cfa3f6" /></linearGradient>
      <radialGradient id="cc-glow" cx=".5" cy=".5" r=".5"><stop offset="0" stopColor="#cfa3f6" stopOpacity=".35" /><stop offset="1" stopColor="#cfa3f6" stopOpacity="0" /></radialGradient>
    </defs>
    <ellipse cx={W * 0.45} cy={mid} rx={W * 0.45} ry={H * 0.42} fill="url(#cc-glow)" />
    <g transform={`rotate(-14 ${W / 2} ${mid})`}>
      {rungs.map(r => <line key={r.x} x1={r.x} x2={r.x} y1={r.a} y2={r.b} stroke="url(#cc-hx)" strokeWidth="1.2" strokeLinecap="round" opacity={r.o} />)}
      <path d={strand(1)} fill="none" stroke="url(#cc-hx)" strokeWidth="2.4" strokeLinecap="round" />
      <path d={strand(-1)} fill="none" stroke="url(#cc-hx)" strokeWidth="2.4" strokeLinecap="round" opacity=".7" />
      {rungs.filter((_, i) => i % 2 === 0).map(r => <circle key={r.x} cx={r.x} cy={r.a} r="3.2" fill="#fcfdff" stroke="url(#cc-hx)" strokeWidth="1.4" />)}
    </g>
  </svg>;
}

