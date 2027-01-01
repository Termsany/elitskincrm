/**
 * Words and order of the admin home: an amount the way it is said, and what the manager does next. No db import: the page uses
 * it. The tree above it is lib/home-tree-core.
 */
import { A_GAP, type Need } from "@/lib/dash-health";

/** «8 آلاف»، «18 ألف»، «1.2 مليون»، «900»: a rounded amount the way it is said, its number and word kept on one line. */
export function amountAr(n: number, decimals = false) {
  const a = Math.abs(n);
  if (a >= 999_500) return `${Number((a / 1e6).toFixed(2))}\u00a0مليون`;
  if (a < 1000 && (decimals || a < 500)) return String(Math.round(a));
  const v = decimals ? Number((a / 1000).toFixed(1)) : Math.round(a / 1000);
  return v === 1 ? "ألف" : v === 2 ? "ألفين" : `${v}\u00a0${Number.isInteger(v) && v >= 3 && v <= 10 ? "آلاف" : "ألف"}`;
}

/* ───────────── the next step ───────────── */

/** `rep` opens that rep on the page, `kind` lists those doctors; the rest behave as on lib/dash-health. */
export type Step = Omit<Need, "run"> & { run?: Need["run"] | "rep" | "kind"; arg?: string };
/**
 * What the manager does next, one order for the whole page: a rep who needs him, plans to approve, visits to review,
 * customers who stopped buying, distributor invoices with no customer (their sales count for no clinic), then the remaining
 * needs in their own order. Snoozed ones are left out.
 */
export function homeSteps(i: { needs: Need[]; act: Array<{ rep_id: string; name: string; why: string }>; stopped: number; lateA: number; unnamed: number }, snoozed: readonly string[] = []): Step[] {
  const first = i.needs.filter(n => n.id === "approve" || n.id === "red"), rest = i.needs.filter(n => n.id !== "approve" && n.id !== "red");
  const n = i.stopped;
  return [
    ...i.act.map((r): Step => ({ id: `rep-${r.rep_id.slice(0, 13)}`, icon: "reps", tone: "red", title: `${r.name}: يحتاج تدخل`, sub: r.why, cta: "افتح يومه", run: "rep", arg: r.rep_id, snooze: true })),
    ...first,
    ...(n > 0 ? [{ id: "stopped", icon: "sales", tone: "amber" as const, title: n === 1 ? "عميل توقف عن الشراء" : n === 2 ? "عميلان توقفا عن الشراء" : `${n} ${n <= 10 ? "عملاء" : "عميلًا"} توقفوا عن الشراء`, sub: "كانوا يطلبون بانتظام. زيارة تعرف السبب", cta: "اعرضهم", run: "kind" as const, arg: "stopped", snooze: true }] : []),
    ...(i.unnamed > 0 ? [{ id: "unnamed", icon: "receipt", tone: "amber" as const, title: i.unnamed === 1 ? "فاتورة موزّع بلا عميل" : i.unnamed === 2 ? "فاتورتا موزّع بلا عميل" : `${i.unnamed} ${i.unnamed <= 10 ? "فواتير" : "فاتورة"} موزّع بلا عميل`, sub: "مبيعاتها لا تُحسب لأي عيادة حتى تختار العميل", cta: "حدّد العميل", href: "/admin/team#dist-h", snooze: true }] : []),
    // class A doctors late and in no coming plan are listed on this page, so the step counts that list and opens it
    ...rest.map((x): Step => x.id === A_GAP && i.lateA > 0 ? { ...x, title: i.lateA === 1 ? "طبيب فئة A\u200F لم يُزر" : i.lateA === 2 ? "طبيبان فئة A\u200F لم يُزارا" : `${i.lateA} ${i.lateA <= 10 ? "أطباء" : "طبيبًا"} فئة A\u200F لم يُزاروا`, sub: "تأخرت زيارتهم وليسوا في خطة قادمة", href: undefined, run: "kind", arg: "a", snooze: true } : x),
  ].filter(s => !snoozed.includes(s.id));
}
