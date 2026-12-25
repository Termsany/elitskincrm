"use client";
import { Icon } from "@/components/Icon";
import { saveUrl } from "@/lib/save-file";
import { sarExact } from "@/lib/fmt";
import { Pill, TONE } from "@/components/ui";

export type Cat = { id: string; code: string; name: string; icon: string; monthly_cap: number | null; receipt_required_above: number; allows_doctor: boolean; active: boolean; destinations?: Dest[] };
export type Dest = { id: string; name: string; amount: number; active: boolean };
export type Exp = {
  id: string; rep_id: string; rep_name: string; category_id: string; category_code: string; category_name: string; category_icon: string;
  expense_date: string; amount: number; vat_amount: number; merchant: string; description: string; doctor_id: string | null; doctor_name: string | null;
  status: "pending" | "approved" | "rejected" | "reimbursed"; review_note: string; reviewer_name: string | null; reimbursed_at: string | null; payment_ref: string;
  receipts: Array<{ id: string; file_name: string; mime_type: string }>; flags: string[]; paid_from_custody: boolean; destination_id?: string | null;
};
/** Expense amounts keep their halalas when they have any. */
export const sar = sarExact;
const STATUS: Record<Exp["status"], [string, string]> = {
  pending: ["بانتظار الاعتماد", TONE.warn],
  approved: ["معتمد", TONE.ok],
  reimbursed: ["تم الصرف", "bg-[var(--accent)] text-[var(--accent-ink)]"],
  rejected: ["مرفوض", TONE.bad],
};
/** Category colour from the theme: the accent for most, warm for hospitality and print, red for events, neutral otherwise. */
const CAT_TONE: Record<string, string> = { fuel: "var(--accent-strong)", parking: "var(--ink-soft)", hospitality: "var(--warn)", promo: "var(--accent-strong)", events: "var(--danger)", travel: "var(--accent-strong)", phone: "var(--accent-strong)", print: "var(--warn)", other: "var(--ink-soft)" };
export const tone = (code: string) => CAT_TONE[code] || "var(--accent-strong)";
export function StatusPill({ s }: { s: Exp["status"] }) { const [l, c] = STATUS[s]; return <span className={`inline-flex shrink-0 items-center whitespace-nowrap rounded-full px-2.5 py-0.5 text-[11.5px] font-medium ${c}`}>{l}</span>; }
/** Marks an expense paid out of the rep's cash custody (never reimbursed to him). */
export function CustodyMark({ e }: { e: Exp }) { return e.paid_from_custody ? <Pill tone="mute"><Icon name="receipt" size={11} />من العهدة</Pill> : null; }
export function CatIcon({ code, icon, size = 40 }: { code: string; icon: string; size?: number }) {
  const c = tone(code);
  return <span className="flex shrink-0 items-center justify-center rounded-xl" style={{ width: size, height: size, color: c, background: `color-mix(in oklab, ${c} 14%, var(--surface))` }}><Icon name={icon} size={Math.round(size * 0.5)} /></span>;
}
export function Receipts({ e }: { e: Exp }) {
  if (!e.receipts.length) return null;
  return <div className="flex flex-wrap gap-1.5">{e.receipts.map((r, i) => <button key={r.id} type="button" onClick={ev => { ev.stopPropagation(); void saveUrl(`/api/expenses/${e.id}/receipts/${r.id}`, `إيصال ${i + 1}`).catch(() => {}); }} className="inline-flex min-h-11 items-center gap-1 rounded-xl bg-[var(--surface-2)] px-3 text-[12.5px] font-medium text-[var(--ink)] hover:text-[var(--accent-text)]"><Icon name="file" size={14} />إيصال {i + 1}</button>)}</div>;
}
export function Flags({ flags }: { flags: string[] }) {
  if (!flags.length) return null;
  return <div className="flex flex-wrap gap-1">{flags.map(f => <Pill key={f} tone="warn"><Icon name="warn" size={11} />{f}</Pill>)}</div>;
}
