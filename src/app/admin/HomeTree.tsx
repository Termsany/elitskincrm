"use client";
import "./home-tree.css";
import Link from "next/link";
import { Fragment, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { L } from "@/lib/fmt";
import type { Order } from "@/lib/orders-core";
import { TABS, amount, buildTrees, done, explain, findIn, monthTarget, nodeAt, notYet, onPlan, pctText, plan, ratio, treeTitle, type Lens, type Tab, type TreeData, type TreeNode } from "@/lib/home-tree-core";
import { Icon } from "@/components/Icon";
import { useToast } from "@/components/Toast";
import { treeArt, type Look, type Scene, type TreeArt } from "./home-tree-draw";

/** What the tree is showing: the view, the chosen node's path, the open branch, a day, the month end or not, and the what-if pace. */
export type View = { t: Tab; s: string; o: string | null; m: number | null; f: boolean; x: number };
export const START: View = { t: "team", s: "r", o: null, m: null, f: false, x: 1 };
const first = (path: string) => path === "r" ? null : path.split("/")[0];
const OPEN: Record<Tab, [string, string]> = { team: ["/sales", "افتح «المبيعات»"], prods: ["/sales?tab=products", "افتح «المنتجات»"], visits: ["/visits", "افتح «الزيارات»"], orders: ["/orders", "افتح «الأوردرات»"] };
const WIDE = "(min-width: 1240px)";

/**
 * The home as a tree (owner's request, 1 Jan 2027): the company's heart, its reps, products, visits or orders, and what is under
 * each, on the month's working days. Pressing a card or a day explains it beside the tree; the page around follows the chosen rep.
 */
export function HomeTree({ data, orders, view, onView, onGuide, onDay, onSales, night, onNight, head }: {
  data: TreeData; orders: Order[]; view: View; onView: (v: View) => void; onGuide: (repId: string) => void; onDay: () => void; onSales: () => void; night: boolean; onNight: () => void; head: string;
}) {
  const toast = useToast();
  const stage = useRef<HTMLElement>(null), canvas = useRef<HTMLCanvasElement>(null), core = useRef<HTMLButtonElement>(null), pan = useRef<HTMLElement>(null), art = useRef<TreeArt | null>(null), tools = useRef<HTMLDivElement>(null);
  const [q, setQ] = useState(""); const [wide, setWide] = useState(true); const [panSeen, setPanSeen] = useState(true); const [turn, setTurn] = useState(0);
  const trees = useMemo(() => buildTrees(data, orders, view.x), [data, orders, view.x]);
  const root = trees[view.t], lens: Lens = useMemo(() => ({ m: view.t === "orders" ? null : view.m, f: view.f, td: data.td }), [view.t, view.m, view.f, data.td]);
  const openKid = root.kids.find(k => k.id === (view.o ?? first(view.s))) ?? root.kids.find(k => k.kids.length > 0) ?? root.kids[0], open = openKid?.id ?? "";
  const node = nodeAt(root, view.s), sel = node === root ? "r" : view.s;
  const dayName = (d: string, o: Intl.DateTimeFormatOptions = { weekday: "long", day: "numeric", month: "long" }) => new Date(`${d}T12:00:00`).toLocaleDateString(L, o);
  const monthName = dayName(`${data.month}-01`, { month: "long" }), fc = root.fc;

  const look = (n: TreeNode, parent: TreeNode | null): Look => {
    const p = ratio(n, lens), v = notYet(n, lens) ? 0 : n.now ? n.now[1] : done(n, lens), all = parent ? done(parent, lens) : 0;
    // with no target of its own, a clinic (or a product) shows its share of what is above it
    const share = p === null && n.u === "r" && !notYet(n, lens) && parent && all > 0 && v > 0 ? v / all : null;
    return { ok: onPlan(n, lens), p, v, bar: p !== null ? p / 1.3 : share, muted: p === null, alt: share !== null ? `${Math.round(share * 100)}% حصته` : n.u === "r" && v > 0 ? "بلا هدف" : "-", say: x => notYet(n, lens) ? "-" : amount(n.u, x) };
  };
  const scene: Scene = {
    dark: night, stages: !!root.now, days: data.days.length, today: data.td, forecast: view.f && fc, day: lens.m, sel, open, picked: root.now ? root.kids.findIndex(k => k.id === first(sel)) : lens.m ?? -1,
    ring: root.now ? root.kids.map(k => k.now![1] ? k.now![0] === k.now![1] : null) : data.days.map((_, i) => { const l = { ...lens, m: i }; return ratio(root, l) === null ? null : onPlan(root, l); }),
    root: { ...look(root, null), say: x => notYet(root, lens) ? "لم يأتِ بعد" : `${amount(root.u, x)}${root.u === "r" ? " ريال" : ""}`, alt: "-" },
    look: path => { const n = nodeAt(root, path); return look(n, path.includes("/") ? nodeAt(root, first(path)!) : root); },
  };
  const live = useRef(scene); useLayoutEffect(() => { live.current = scene; });

  useEffect(() => { const m = matchMedia(WIDE), set = () => setWide(m.matches); set(); m.addEventListener("change", set); return () => m.removeEventListener("change", set); }, []);
  useEffect(() => { const a = treeArt(stage.current!, canvas.current!, core.current!, () => live.current); art.current = a; return () => a.stop(); }, []);
  useEffect(() => { art.current?.replay(); }, [view.t, wide, turn]);
  useEffect(() => { art.current?.branch(); }, [open]);
  const shape = root.kids.map(k => k.id).join() + openKid?.kids.map(k => k.id).join();
  useEffect(() => { art.current?.measure(); }, [shape]);
  useEffect(() => { const io = new IntersectionObserver(e => setPanSeen(e[0].isIntersecting || e[0].boundingClientRect.top < 0), { threshold: .1 }); io.observe(pan.current!); return () => io.disconnect(); }, []);
  useEffect(() => {
    if (!q) return;
    const key = (e: KeyboardEvent) => { if (e.key === "Escape") setQ(""); }, away = (e: MouseEvent) => { if (!tools.current?.contains(e.target as Node)) setQ(""); };
    document.addEventListener("keydown", key); document.addEventListener("mousedown", away); return () => { document.removeEventListener("keydown", key); document.removeEventListener("mousedown", away); };
  }, [q]);
  useEffect(() => () => { if ("speechSynthesis" in window) speechSynthesis.cancel(); }, []);

  const pick = (path: string) => onView({ ...view, s: path, o: first(path) ?? view.o });
  const pickDay = (i: number | null) => onView({ ...view, m: i });
  const go = (t: Tab, path = "r") => onView({ ...view, t, s: path, o: first(path), m: null });
  const pressCore = (e: React.MouseEvent) => {
    const i = e.detail ? art.current?.ringAt(e.clientX, e.clientY) ?? null : null;
    if (i === null) return onView({ ...view, s: "r", m: null });
    if (root.now) return pick(root.kids[i].id);
    onView({ ...view, s: "r", m: view.m === i ? null : i });
  };
  const speak = () => {
    if (!("speechSynthesis" in window)) return toast("المتصفح لا يدعم القراءة الصوتية", "error");
    speechSynthesis.cancel(); const u = new SpeechSynthesisUtterance(said); u.lang = "ar-SA"; speechSynthesis.speak(u);
  };

  const when = lens.m !== null ? dayName(data.days[lens.m]) : root.now ? "المفتوحة الآن" : view.f && fc ? `متوقع آخر ${monthName}` : data.td < 0 ? `قبل أول يوم عمل في ${monthName}` : `حتى ${data.days[data.td] === data.today ? "اليوم" : dayName(data.days[data.td])}`;
  // visits and doctors have no forecast: beside the month-end figures they stay «so far»
  const nodeWhen = view.f && fc && !node.fc && lens.m === null ? "حتى اليوم" : when;
  const title = treeTitle(root, lens, data.days[0] ? dayName(data.days[0]) : ""), said = explain(node, lens);
  const measure = root.now ? "في وقتها" : view.f && fc && lens.m === null ? "من هدف الشهر" : lens.m !== null ? "من خطة هذا اليوم" : "من الخطة حتى اليوم";
  const rootSays = ratio(root, lens) !== null ? measure : root.now ? "لا أوردرات مفتوحة" : notYet(root, lens) || data.td < 0 ? "لم يبدأ بعد" : root.u === "r" ? "لا هدف مسجل" : "لا خطة مرسلة";
  const p = ratio(node, lens), a = done(node, lens), b = plan(node, lens), tone = p === null ? "mu" : onPlan(node, lens) ? "ok" : "no";
  const end = { ...lens, m: null, f: true }, endP = ratio(node, end), target = monthTarget(node);
  const facts: Array<[string, string, string?]> = node.now
    ? [["في وقتها", amount("o", a)], ["كل المفتوح", amount("o", b)], ["متأخر", amount("o", b - a), b > a ? "no" : ""], ["من كل 100 متأخر", b ? String(Math.round((b - a) / b * 100)) : "-"]]
    : [[view.f && node.fc ? "المتوقع" : "الفعلي", notYet(node, lens) ? "-" : amount(node.u, a)], [view.f && node.fc && lens.m === null ? "هدف الشهر" : "الخطة", p === null && b < 1e-6 ? "لا توجد" : amount(node.u, b)],
      ["الفرق", p === null ? "-" : `${a - b > .5 ? "\u200e+" : ""}${amount(node.u, a - b)}`, p === null ? "" : tone],
      node.fc ? view.f ? ["حتى اليوم", amount(node.u, done(node, { ...lens, m: null, f: false }))] : ["المتوقع آخر الشهر", data.td < 0 ? "-" : amount(node.u, done(node, end)), endP === null ? "" : endP >= .99 ? "ok" : "no"]
        : node.u === "d" ? ["في القائمة", amount("d", target)] : ["خارج الخطة", node.outside === undefined ? "-" : amount("v", node.outside)]];
  const rep = data.reps.find(r => r.id === first(sel) && !r.house), where = sel === "r" ? "الشركة كلها" : sel.includes("/") ? nodeAt(root, first(sel)!).n : root.n;
  const bars = node.am.map((v, i) => i <= data.td ? v : view.f && node.fc ? node.fu[i] : 0), top = Math.max(.01, ...bars, ...node.pm);
  const lit = Math.round(Math.min(1.3, p ?? 0) / 1.3 * 39), hits = q ? findIn(trees, q) : [];

  const card = (n: TreeNode, path: string, i: number, kid = false) => <button key={path} type="button" data-path={path} aria-pressed={sel === path} onClick={() => pick(sel === path ? "r" : path)}
    aria-label={`${n.n}: ${notYet(n, lens) ? "لم يأتِ بعد" : amount(n.u, n.now ? n.now[1] : done(n, lens))}${ratio(n, lens) === null ? "" : `، ${pctText(ratio(n, lens))} ${measure}`}`}
    className={`ht-cd ht-gl ${sel === path ? "sel on" : !kid && path === open && sel !== "r" ? "on" : ""}`} style={{ "--d": `${(kid ? i * .07 : .35 + i * .08).toFixed(2)}s` } as React.CSSProperties}>
    <span>{n.sub ? <><strong>{n.n}</strong> <bdi>{n.sub}</bdi></> : <bdi>{n.n}</bdi>}</span><div><b data-v /><em className={`n ${ratio(n, lens) === null ? "mu" : onPlan(n, lens) ? "ok" : "no"}`} data-p /></div><i className="ht-tr"><i data-f className={ratio(n, lens) === null ? "mu" : onPlan(n, lens) ? "ok" : "no"} /></i></button>;
  const kids = openKid?.kids.map((n, j) => card(n, `${open}/${n.id}`, j, true)) ?? [];
  const stageKey = `${view.t}-${turn}`; // another view, or «إعادة العرض»: the cards come in again

  return <section className="ht" aria-label="شجرة الشهر">
    <header className="ht-top">
      <div className="ht-hd" aria-live="polite"><p>{head}</p><h1>{title}</h1></div>
      <div className="ht-tools" ref={tools}>
        <input className="ht-q ht-gl" type="search" value={q} onChange={e => setQ(e.target.value)} placeholder="ابحث في الشجرة" aria-label="ابحث في الشجرة" autoComplete="off" />
        {q.trim() && <div className="ht-hits">{hits.map(h => <button key={`${h.t}${h.path}`} type="button" onClick={() => { setQ(""); go(h.t, h.path); }}><bdi>{h.n}</bdi><small>{h.where}</small></button>)}{!hits.length && <p>لا شيء بهذا الاسم</p>}</div>}
        <button type="button" className="ht-tb ht-gl max-sm:!hidden" onClick={() => setTurn(x => x + 1)}>إعادة العرض</button>
        <button type="button" className="ht-tb ht-gl" aria-pressed={night} onClick={onNight}>{night ? "نهاري" : "ليلي"}</button>
      </div>
    </header>
    <div className="ht-bar">
      <div className="ht-tabs ht-gl" role="tablist" aria-label="زاوية العرض">{TABS.map(([t, label]) => <button key={t} type="button" role="tab" aria-selected={t === view.t} onClick={() => { if (t !== view.t) go(t); }}>{label}</button>)}</div>
      {fc && <><div className="ht-tabs ht-gl" role="group" aria-label="الفترة">{([[false, "حتى اليوم"], [true, "متوقع آخر الشهر"]] as const).map(([f, label]) => <button key={label} type="button" aria-pressed={view.f === f} onClick={() => onView({ ...view, f })}>{label}</button>)}</div>
        <div className="ht-pace"><label htmlFor="ht-x">لو تغيّر الشغل اليومي</label><input id="ht-x" type="range" min={70} max={140} value={Math.round(view.x * 100)} onChange={e => onView({ ...view, x: Number(e.target.value) / 100, f: true })} /><b className="n">{view.x > 1 ? "+" : view.x < 1 ? "−" : ""}{Math.abs(Math.round(view.x * 100) - 100)}%</b></div></>}
    </div>

    <section ref={stage} className="ht-stage" aria-label="الشجرة">
      <canvas ref={canvas} aria-hidden="true" />
      <button ref={core} type="button" className="ht-core" onClick={pressCore} aria-label={`${root.n} ${pctText(ratio(root, lens))} ${rootSays}. اضغط يومًا في الحلقة لتراه`}>
        <span><b data-cp className="n" /><i>{rootSays}</i></span><span className="ht-cap"><b data-cv /><span>{root.n}</span></span></button>
      <div key={stageKey} className={`ht-col ${wide && root.kids.length > 6 ? "tight" : ""}`}>{root.kids.map((n, i) => <Fragment key={n.id}>{card(n, n.id, i)}{!wide && n.id === open && kids.length > 0 && <div className="ht-kid" key={open}>{kids}</div>}</Fragment>)}</div>
      {wide && <div key={`${stageKey}-${open}`} className="ht-col ht-kid">{kids}</div>}
      <aside ref={pan} className="ht-pan" aria-label="تفاصيل المختار">
        <div aria-live="polite"><p className="ht-cr">{where}، {nodeWhen}</p><h2><bdi>{node.n}</bdi></h2></div>
        <div className="ht-big"><b className="n">{pctText(p)}</b><span className="ht-cr">{p === null ? "لا شيء للمقارنة" : view.f && fc && !node.fc && lens.m === null ? "من الخطة حتى اليوم" : measure}</span></div>
        <div className="ht-mt" aria-hidden="true">{Array.from({ length: 39 }, (_, i) => <i key={i} className={i === 30 ? "g" : i < lit ? tone : ""} />)}</div>
        <dl className="ht-fc">{facts.map(([k, v, c]) => <div key={k}><dt>{k}</dt><dd className={c}>{v}</dd></div>)}</dl>
        {!node.now && <><div className="ht-row"><span>يوم بيوم</span><span>الخط الذهبي هو الخطة</span></div>
          <div key={view.t + sel} className={`ht-ch ${lens.m !== null ? "pick" : ""}`}>{data.days.map((d, i) => { const ahead = i > data.td, label = `${dayName(d)}: ${ahead && !(view.f && node.fc) ? "لم يأتِ بعد" : `${amount(node.u, bars[i])}${ahead ? " متوقع" : ""}`}، والخطة ${amount(node.u, node.pm[i])}`;
            return <button key={d} type="button" aria-pressed={lens.m === i} aria-label={label} title={label} onClick={() => pickDay(lens.m === i ? null : i)}><u><i className={`${node.pm[i] < 1e-6 ? "mu" : bars[i] >= node.pm[i] * .99 ? "ok" : "no"} ${ahead ? "f" : ""}`} style={{ height: bars[i] / top * 104 }} />{node.pm[i] > 0 && <s style={{ bottom: node.pm[i] / top * 104 }} />}</u><small>{i % 5 ? "" : Number(d.slice(8))}</small></button>; })}</div></>}
        <p className="ht-say">{said}</p>
        <div className="ht-act">
          {rep && (view.t === "team" || view.t === "visits") ? <><button type="button" className="ht-go" onClick={() => onGuide(rep.id)}>أرسل توجيهًا</button><button type="button" className="ht-gl" onClick={onDay} aria-label={`يوم ${rep.name} وأطباؤه`}>يومه</button></>
            : fc && monthTarget(root) < 1 ? <Link className="ht-go" href="/sales?tab=goals">سجّل أهداف {monthName}</Link>
            : view.t === "team" ? <button type="button" className="ht-go" onClick={onSales}>تفاصيل المبيعات</button> : <Link className="ht-go" href={OPEN[view.t][0]}>{OPEN[view.t][1]}</Link>}
          <button type="button" className="ht-gl" onClick={speak}>اسمعها</button>
        </div>
      </aside>
    </section>
    {data.noRep > 0 && fc && <p className="ht-note">في دفترة {amount("r", data.noRep)} ريال بلا مندوب: محسوبة في المنتجات وليست في مبيعات الفريق.</p>}
    {!panSeen && (sel !== "r" || lens.m !== null) && <button type="button" className="ht-mini" onClick={() => pan.current?.scrollIntoView({ behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth", block: "start" })}><span><b>{node.n}</b><small>{notYet(node, lens) ? "-" : amount(node.u, a)}</small></span><b className={`n ${tone} !text-[20px]`}>{pctText(p)}</b><small className="inline-flex items-center gap-1">التفاصيل<Icon name="chevron-left" size={16} /></small></button>}
  </section>;
}
