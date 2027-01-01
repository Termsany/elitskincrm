/**
 * The pure half of the home's tree (owner's request, 1 Jan 2027): the month as a company, its branches and their branches, each
 * with what was done and what was planned on every working day. No db import: the page builds its views from it. The figures come
 * from lib/home-tree (sales, plans, class-A doctors) and /api/orders; nothing is measured twice.
 */
import type { Order, Stage } from "@/lib/orders-core";
import { STAGE_AR } from "@/lib/orders-core";
import { amountAr } from "@/lib/home-board-core";

/** r riyals, v visits, d doctors, o orders. */
export type Unit = "r" | "v" | "d" | "o";
export type Tab = "team" | "prods" | "visits" | "orders";
export const TABS: Array<[Tab, string]> = [["team", "الفريق"], ["prods", "المنتجات"], ["visits", "الزيارات"], ["orders", "الأوردرات"]];

/** Every array has one value per working day of the month (`days`, Sun–Thu). */
export type TreeRep = { id: string; name: string; house: boolean; /** indexes of his approved leave days */ off: number[];
  products: Array<{ id: string; name: string; target: number; a: number[] }>;
  visits: { open: number; outside: number; cls: Array<{ cls: string; plan: number[]; done: number[] }> }; classA: { total: number; a: number[] } | null };
export type TreeData = { today: string; month: string; days: string[]; /** index of the last working day up to today, −1 before the first */ td: number;
  reps: TreeRep[]; /** sales credited to reps who left */ former: number[]; /** sales in Daftra with no rep: in the products, not in the team */ noRep: number;
  products: Array<{ id: string; name: string; rep: string; target: number; a: number[]; clinics: Array<{ id: string; name: string; a: number[] }> }> };

export type TreeNode = { id: string; n: string; sub: string; u: Unit;
  /** done per day (up to today), the days still to come at the chosen pace, and the plan per day */
  am: number[]; fu: number[]; pm: number[];
  /** today's planned visits whose day is not over: not counted as late */ open: number;
  /** false: no month-end forecast (visits, doctors, orders) */ fc: boolean;
  /** orders are a picture of this moment: [on time, all] */ now?: [number, number]; outside?: number; kids: TreeNode[] };
export type Trees = Record<Tab, TreeNode>;

const sum = (a: number[]) => a.reduce((x, y) => x + y, 0);
const upTo = (a: number[], td: number) => sum(a.slice(0, Math.max(td, 0) + 1));
const zero = (n: number) => Array.from({ length: n }, () => 0);
const addAll = (rows: number[][], n: number) => rows.reduce((t, r) => t.map((v, i) => v + (r[i] ?? 0)), zero(n));
/** A month target over the working days he is not on leave (over all of them when he is away the whole month). */
function spread(target: number, n: number, off: number[]) {
  const on = Array.from({ length: n }, (_, i) => !off.includes(i)), k = on.filter(Boolean).length;
  return on.map(w => k ? (w ? target / k : 0) : target / n);
}
/** The days still to come at his average so far × `pace`: the month end is then the «المتوقع» of /sales when pace is 1. */
function ahead(a: number[], td: number, off: number[], pace: number) {
  const passed = a.filter((_, i) => i <= td && !off.includes(i)).length, avg = passed ? upTo(a, td) / passed : 0;
  return a.map((_, i) => i > td && !off.includes(i) ? avg * pace : 0);
}
const group = (id: string, n: string, sub: string, kids: TreeNode[], days: number): TreeNode => ({ id, n, sub, u: kids[0]?.u ?? "r", kids, open: kids.reduce((s, k) => s + k.open, 0), fc: kids.every(k => k.fc),
  am: addAll(kids.map(k => k.am), days), fu: addAll(kids.map(k => k.fu), days), pm: addAll(kids.map(k => k.pm), days) });

const ORDER_STAGES: Stage[] = ["returned", "manager", "approval", "print", "deliver"];
function ordersTree(orders: Order[]): TreeNode {
  const leaf = (id: string, n: string, list: Order[], kids: TreeNode[] = []): TreeNode => ({ id, n, sub: "", u: "o", am: [], fu: [], pm: [], open: 0, fc: false, kids, now: [list.filter(o => !(o.late > 0)).length, list.length] });
  const open = orders.filter(o => ORDER_STAGES.includes(o.stage));
  return leaf("r", "الأوردرات المفتوحة", open, ORDER_STAGES.map(s => { const at = open.filter(o => o.stage === s), reps = [...new Map(at.map(o => [o.rep_id, o.rep])).entries()];
    return leaf(s, STAGE_AR[s], at, reps.map(([id, name]) => leaf(id, name, at.filter(o => o.rep_id === id)))); }));
}

/** The four views. `pace` is the what-if: the daily work still to come as a share of the average so far. */
export function buildTrees(d: TreeData, orders: Order[], pace = 1): Trees {
  const N = d.days.length, { td } = d;
  const sales = (id: string, n: string, sub: string, a: number[], target: number, off: number[], kids: TreeNode[] = []): TreeNode => ({ id, n, sub, u: "r", am: a, fu: ahead(a, td, off, pace), pm: spread(target, N, off), open: 0, fc: true, kids });
  const visits = (r: TreeRep, id: string, n: string): TreeNode => {
    const kids = r.visits.cls.map((c): TreeNode => ({ id: c.cls || "-", n: c.cls ? `فئة ${c.cls}\u200f` : "بلا فئة", sub: "", u: "v", am: c.done, fu: zero(N), pm: c.plan, open: 0, fc: false, kids: [] }));
    return { ...group(id, n, "", kids, N), u: "v", fc: false, open: r.visits.open, outside: r.visits.outside };
  };
  const left = d.former.some(v => v) ? [{ ...sales("former", "مندوبون سابقون", "", d.former, 0, []), fu: zero(N) }] : [];
  const reps = d.reps.map(r => {
    const prods = r.products.map(p => sales(p.id, p.name, "", p.a, p.target, r.off));
    const field = r.house ? [] : [visits(r, "visits", "الزيارات"), ...(r.classA ? [{ id: "a", n: "أطباء فئة A\u200f", sub: "", u: "d" as const, am: r.classA.a, fu: zero(N), pm: spread(r.classA.total, N, r.off), open: 0, fc: false, kids: [] }] : [])];
    return { ...group(r.id, r.name, r.products.map(p => p.name).join("، "), prods, N), fc: true, u: "r" as const, kids: [...prods, ...field] };
  });
  return {
    team: { ...group("r", "مبيعات الفريق", "", [...reps, ...left], N), u: "r", fc: true },
    prods: { ...group("r", "مبيعات المنتجات", "", d.products.map(p => sales(p.id, p.name, p.rep, p.a, p.target, [], p.clinics.map(c => sales(c.id, c.name, "", c.a, 0, [])))), N), u: "r", fc: true },
    visits: { ...group("r", "زيارات الخطة", "", d.reps.filter(r => !r.house).map(r => visits(r, r.id, r.name)), N), u: "v", fc: false, outside: d.reps.reduce((s, r) => s + r.visits.outside, 0) },
    orders: ordersTree(orders),
  };
}

/* ───────────── reading a node ───────────── */

/** What is asked of the tree: one day (`m`), or the month so far, or its end (`f`). */
export type Lens = { m: number | null; f: boolean; td: number };
/** A day that has not come yet and is not being forecast. */
export const notYet = (n: TreeNode, l: Lens) => !n.now && l.m !== null && l.m > l.td && !(l.f && n.fc);
export function done(n: TreeNode, l: Lens): number {
  if (n.now) return n.now[0];
  const end = l.f && n.fc;
  if (l.m !== null) return l.m <= l.td ? n.am[l.m] : end ? n.fu[l.m] : 0;
  return upTo(n.am, l.td) + (end ? sum(n.fu.slice(l.td + 1)) : 0);
}
export function plan(n: TreeNode, l: Lens): number {
  if (n.now) return n.now[1];
  if (l.m !== null) return n.pm[l.m];
  return l.f && n.fc ? sum(n.pm) : l.td < 0 ? 0 : sum(n.pm.slice(0, l.td + 1)) - n.open;
}
/** Done ÷ plan; null when there is no plan to measure against or the day has not come. */
export const ratio = (n: TreeNode, l: Lens) => { const b = plan(n, l); return notYet(n, l) || b < 1e-6 ? null : done(n, l) / b; };
/** Within 1% of the plan reads as on plan, as in home-board-core.gapOf. */
export const onPlan = (n: TreeNode, l: Lens) => { const p = ratio(n, l); return p === null || p >= .99; };
export const monthTarget = (n: TreeNode) => sum(n.pm);
/** What each working day left must bring to reach the month's target. */
export const perDay = (n: TreeNode, td: number) => { const left = n.pm.slice(td + 1).filter(v => v > 0).length; return left ? Math.max(0, monthTarget(n) - upTo(n.am, td)) / left : null; };

/** A node by its path («r», «rep», «rep/product»); the root when it is gone from the fresh figures. */
export function nodeAt(root: TreeNode, path: string): TreeNode {
  if (path === "r") return root;
  let n: TreeNode | undefined = root;
  for (const id of path.split("/")) n = n?.kids.find(k => k.id === id);
  return n ?? root;
}

/** one, two, a few, many */
const WORD: Record<Exclude<Unit, "r">, [string, string, string, string]> = { v: ["زيارة واحدة", "زيارتان", "زيارات", "زيارة"], d: ["طبيب واحد", "طبيبان", "أطباء", "طبيبًا"], o: ["أوردر واحد", "أوردران", "أوردرات", "أوردرًا"] };
export function amount(u: Unit, v: number): string {
  const sign = v < -.5 ? "\u200e−" : "";
  if (u === "r") return sign + amountAr(v, true);
  const r = Math.abs(Math.round(v)), few = r % 100 >= 3 && r % 100 <= 10;
  if (!sign && (r === 1 || r === 2)) return WORD[u][r - 1];
  return `${sign}${r}\u00a0${WORD[u][few ? 2 : r ? 3 : 2]}`;
}
export const pctText = (p: number | null) => p === null ? "-" : `${Math.round(p * 100)}%`;
const late = (n: number) => n === 1 ? "أوردر واحد متأخر" : n === 2 ? "أوردران متأخران" : `${n} ${n <= 10 ? "أوردرات" : "أوردرًا"} متأخرة`;

/** The page's title. */
export function treeTitle(r: TreeNode, l: Lens, starts: string): string {
  if (r.now) return !r.now[1] ? "لا أوردرات مفتوحة" : r.now[0] === r.now[1] ? "كل الأوردرات في وقتها" : `${late(r.now[1] - r.now[0])} من ${r.now[1]}`;
  if (l.m === null && l.td < 0 && !l.f) return monthTarget(r) > 0 && r.u === "r" ? `هدف الشهر ${amount("r", monthTarget(r))} ريال، وأول يوم عمل ${starts}` : `أول يوم عمل ${starts}`;
  if (notYet(r, l)) return "هذا اليوم لم يأتِ بعد";
  const a = done(r, l), b = plan(r, l), g = a - b, riyal = r.u === "r" ? " ريال" : "";
  if (b < 1e-6) return r.u === "r" ? `${r.n}: ${amount("r", a)} ريال، ولا هدف مسجل` : `${r.n}: لا خطة في هذه الفترة`;
  if (Math.abs(a / b - 1) < .01) return `${r.n} على الخطة`;
  const end = l.f && r.fc && l.m === null;
  return `${r.n} ${end ? (g > 0 ? "تتخطى هدف الشهر" : "تقل عن هدف الشهر") : g > 0 ? "سابقة للخطة" : "متأخرة عن الخطة"} بـ\u00a0${amount(r.u, Math.abs(g))}${riyal}`;
}

/** The sentence beside a chosen node: how far from the plan, its best and weakest branch, and what each day left must bring. */
export function explain(n: TreeNode, l: Lens): string {
  if (n.now) {
    const x = n.now[1] - n.now[0];
    if (!n.now[1]) return `${n.n}: لا أوردرات هنا الآن.`;
    if (!x) return `${n.n}: كله في وقته.`;
    const at = n.kids.filter(k => k.now && k.now[1] > k.now[0]).map(k => k.n);
    return `${late(x)}.${at.length ? ` عند: ${at.join("، ")}.` : ""}`;
  }
  if (notYet(n, l)) return `لا شغل مسجل في هذا اليوم بعد. الخطة ${amount(n.u, plan(n, l))}.`;
  const p = ratio(n, l);
  if (p === null) {
    if (l.td < 0 && l.m === null) return monthTarget(n) > 0 ? `الشهر لم يبدأ عمله بعد. المطلوب فيه ${amount(n.u, monthTarget(n))}.` : "الشهر لم يبدأ عمله بعد.";
    return n.u === "r" ? `${n.n}: بيع ${amount("r", done(n, l))} ريال، ولا هدف مسجل للمقارنة.` : `${n.n}: لا خطة مرسلة في هذه الفترة.`;
  }
  const d = Math.round(Math.abs(p - 1) * 100), end = l.f && n.fc && l.m === null;
  const out = [`${n.n} ${d < 1 ? "على الخطة" : `${p > 1 ? "أعلى من" : "أقل من"} ${end ? "الهدف" : "الخطة"} بـ\u00a0${d}%`}.`];
  const ks = n.kids.filter(k => ratio(k, l) !== null).sort((a, b) => ratio(b, l)! - ratio(a, l)!);
  if (ks.length > 1) {
    if (ratio(ks[0], l)! > 1.005) out.push(`الأفضل: ${ks[0].n}.`);
    const z = ks[ks.length - 1]; if (!onPlan(z, l)) out.push(`الأكثر حاجة للمتابعة: ${z.n}.`);
  }
  const need = n.fc && !l.f && l.m === null && p < .99 ? perDay(n, l.td) : null;
  if (need) out.push(`الوصول للهدف يحتاج ${amount(n.u, need)} كل يوم عمل.`);
  if (n.outside && l.m === null) out.push(`وخارج الخطة: ${amount("v", n.outside)}.`);
  return out.join(" ");
}

export type Hit = { t: Tab; path: string; n: string; where: string };
/** Everything in the four views whose name has the words typed. */
export function findIn(trees: Trees, q: string): Hit[] {
  const s = q.trim().toLowerCase(); if (!s) return [];
  return TABS.flatMap(([t, label]) => trees[t].kids.flatMap(k => [
    ...(`${k.n} ${k.sub}`.toLowerCase().includes(s) ? [{ t, path: k.id, n: k.n, where: label }] : []),
    ...k.kids.filter(x => x.n.toLowerCase().includes(s)).map(x => ({ t, path: `${k.id}/${x.id}`, n: x.n, where: `${label}، ${k.n}` }))])).slice(0, 8);
}
