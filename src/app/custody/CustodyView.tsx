"use client";
import { useRouter } from "next/navigation";
import { Icon } from "@/components/Icon";
import { saveUrl } from "@/lib/save-file";
import { useToast } from "@/components/Toast";
import { api } from "@/lib/api";
import type { Asset, AssetCategory, CashEntry, Condition, CustodyView as Data, ProductMove, ReturnCondition } from "@/lib/custody";
import { fdate } from "@/app/plans/PlanParts";
import { sarExact as sar } from "@/lib/fmt";
import { Empty, Pill, ROW, Section, Stat, INK } from "@/components/ui";

export const CATEGORY: Record<AssetCategory, string> = { device: "جهاز", tablet: "تابلت", stand: "ستاند", marketing: "مواد تسويقية", other: "أخرى" };
export const CONDITION: Record<ReturnCondition, string> = { new: "جديد", good: "جيد", fair: "مقبول", damaged: "تالف", lost: "مفقود" };
export const CONDITIONS = Object.keys(CONDITION).filter(k => k !== "lost") as Condition[];
const CASH_LABEL: Record<CashEntry["type"], string> = { issue: "تسليم نقدي", return: "إرجاع نقدي", settle: "تسوية وإقفال", expense: "مصروف من العهدة" };
const MOVE_LABEL: Record<ProductMove["direction"], string> = { issue: "تسليم", return: "إرجاع", adjust: "تعديل", settle: "تسوية وإقفال" };
const day = (d: string) => fdate(d, { day: "numeric", month: "short", year: "numeric" });
const amount = (n: number) => sar(n).replace(" ر.س", "");

/** Receipt state of an issued item: the rep confirms it; the owner sees whether he did. */
function Receipt({ at, owner, onAck }: { at: string | null; owner: boolean; onAck: () => void }) {
  if (at) return <Pill tone="ok"><Icon name="check" size={11} />{owner ? "استلمه المندوب" : "استلمتَه"}</Pill>;
  if (owner) return <Pill tone="warn">بانتظار تأكيد الاستلام</Pill>;
  return <button type="button" onClick={onAck} className="es-btn-soft !min-h-8 !px-3 !text-[12px]"><Icon name="check" size={14} />تأكيد الاستلام</button>;
}

/** The three parts of a rep's custody. Read-only for the rep (he confirms receipt); the owner can also take an asset back. */
export default function CustodyView({ data, owner = false, onReturnAsset }: { data: Data; owner?: boolean; onReturnAsset?: (a: Asset) => React.ReactNode }) {
  const toast = useToast(); const router = useRouter();
  const ack = async (type: "move" | "asset", id: string) => {
    const r = await api("/api/custody/ack", { body: { type, id } });
    if (!r.ok) { toast(r.error, "error"); return; }
    toast("تم تأكيد الاستلام", "success"); router.refresh();
  };
  const c = data.cash;
  const negative = data.products.filter(p => p.balance < 0);
  return <div className="space-y-4">
    <Section title="العهدة النقدية" sub={c.since ? `منذ آخر تسوية في ${day(c.since)}` : undefined} className="es-card-in">
      <div className="grid grid-cols-3 gap-3">
        <Stat label="الرصيد" value={amount(c.balance)} unit="ر.س" size="fit" />
        <Stat label="المتاح" value={amount(c.available)} unit="ر.س" tone={c.available > 0 ? "ok" : undefined} size="fit" />
        <Stat label="معلّق" value={amount(c.pending)} unit="ر.س" tone={c.pending > 0 ? "warn" : undefined} size="fit" />
      </div>
      <div className="mt-3 flex flex-wrap gap-x-4 gap-y-1 border-t border-[var(--border)] pt-3 text-[12px] tabular-nums text-[var(--muted)]">
        <span>المُسلَّم <b className="text-[var(--ink)]">{sar(c.issued)}</b></span><span>المُرجَع <b className="text-[var(--ink)]">{sar(c.returned)}</b></span><span>المصروف المعتمد <b className="text-[var(--ink)]">{sar(c.spent)}</b></span>
      </div>
      {data.cashHistory.length ? <ul className="mt-4 space-y-2">{data.cashHistory.map(e => e.type === "settle"
        ? <li key={e.id} className="flex items-center gap-2 py-1 text-[11.5px] text-[var(--muted)]"><span className="h-px flex-1 bg-[var(--border)]" />تسوية وإقفال في {day(e.date)} · المتبقي {sar(e.amount)}{e.note ? ` · ${e.note}` : ""}<span className="h-px flex-1 bg-[var(--border)]" /></li>
        : <li key={e.id} className={`${ROW} flex items-start gap-3`}>
          <span className={`grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-[var(--surface)] ${e.type === "issue" ? INK.ok : "text-[var(--ink-soft)]"}`}><Icon name={e.type === "expense" ? "wallet" : "receipt"} size={17} /></span>
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-1.5"><b className="text-[13px] font-medium text-[var(--ink)]">{CASH_LABEL[e.type]}</b>
              {e.type === "expense" && e.status === "pending" && <Pill tone="warn">معلّق</Pill>}
              {e.type === "issue" && <Receipt at={e.acknowledged_at} owner={owner} onAck={() => void ack("move", e.id)} />}</div>
            <div className="mt-0.5 truncate text-[11.5px] text-[var(--muted)]" dir="auto">{[day(e.date), e.note, e.by].filter(Boolean).join(" · ")}</div>
            {e.file && <button type="button" onClick={() => void saveUrl(`/api/custody/files/${e.id}`, "إيصال").catch(() => {})} className="mt-1 inline-flex min-h-11 items-center gap-1 text-[12.5px] font-medium text-[var(--accent-text)]"><Icon name="file" size={14} />الإيصال</button>}
          </div>
          <b className={`shrink-0 text-[14px] font-semibold tabular-nums ${e.type === "issue" ? INK.ok : "text-[var(--ink)]"}`}>{e.type === "issue" ? "+" : "−"}{sar(e.amount)}</b>
        </li>)}</ul> : <Empty icon="receipt" title="لا توجد عهدة نقدية" className="!py-6" />}
    </Section>

    <Section title="عهدة العينات والمنتجات" className="es-card-in">
      {negative.length > 0 && <div className="mb-3"><Pill tone="bad"><Icon name="warn" size={12} />استُخدم أكثر من المُسلَّم في {negative.length} منتج</Pill></div>}
      {data.products.length ? <ul className="space-y-2">{data.products.map(p => <li key={p.product_id} className={`${ROW} flex items-center gap-3`}>
        <div className="min-w-0 flex-1"><b className="block truncate text-[13.5px] font-medium text-[var(--ink)]" dir="auto">{p.product_name}</b>
          <div className="mt-0.5 text-[11.5px] tabular-nums text-[var(--muted)]">استلم {p.issued} · أرجع {p.returned}{p.adjusted ? ` · تعديل ${p.adjusted > 0 ? "+" : ""}${p.adjusted}` : ""} · استخدم {p.used}</div>
          {!!p.unplaced && <div className="mt-0.5 text-[11.5px] text-[var(--warn)]">{p.unplaced} عينة سُجّلت بعد آخر تسوية بتاريخ يسبق التسليم الحالي — غير محسوبة في الرصيد</div>}</div>
        <div className="text-left"><span className={`es-num !text-[26px] ${p.balance < 0 ? INK.bad : ""}`}>{p.balance}</span><span className="es-unit">وحدة</span></div>
      </li>)}</ul> : <Empty icon="samples" title="لا توجد عهدة عينات" className="!py-6" />}
      {data.productMoves.length > 0 && <details className="mt-3 rounded-2xl bg-[var(--surface-2)] px-3 py-2">
        <summary className="cursor-pointer py-1 text-[12.5px] font-medium text-[var(--ink)]">سجل الحركات ({data.productMoves.length})</summary>
        <ul className="mt-2 divide-y divide-[var(--border)]">{data.productMoves.map(m => <li key={m.id} className="flex flex-wrap items-center gap-x-2 gap-y-1 py-2 text-[12px]">
          <b className="font-medium text-[var(--ink)]">{MOVE_LABEL[m.direction]}</b><span className="min-w-0 flex-1 truncate text-[var(--muted)]" dir="auto">{[m.product_name, day(m.date), m.note, m.by].filter(Boolean).join(" · ")}</span>
          {m.direction === "issue" && <Receipt at={m.acknowledged_at} owner={owner} onAck={() => void ack("move", m.id)} />}
          {m.file && <button type="button" aria-label="المرفق" onClick={() => void saveUrl(`/api/custody/files/${m.id}`, "مرفق").catch(() => {})} className="es-iconbtn es-iconbtn-sm text-[var(--accent-text)]"><Icon name="file" size={14} /></button>}
          <b className="tabular-nums text-[var(--ink)]">{m.direction === "settle" ? `المتبقي ${m.qty}` : `${m.direction === "return" || (m.direction === "adjust" && m.qty < 0) ? "−" : "+"}${Math.abs(m.qty)}`}</b>
        </li>)}</ul>
      </details>}
    </Section>

    <Section title="عهدة الأصول" sub={`${data.openAssets} ${owner ? "لدى المندوب" : "لديك"}`} className="es-card-in">
      {data.assets.length ? <ul className="space-y-2">{data.assets.map(a => <li key={a.id} className={`${ROW} ${a.returned_on ? "opacity-70" : ""}`}>
        <div className="flex items-start gap-3">
          <span className="grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-[var(--surface)] text-[var(--ink-soft)]"><Icon name="products" size={17} /></span>
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-1.5"><b className="text-[13.5px] font-medium text-[var(--ink)]" dir="auto">{a.name}</b><Pill>{CATEGORY[a.category]}</Pill>
              {a.returned_on ? <Pill tone="mute">مُسترد</Pill> : <Receipt at={a.acknowledged_at} owner={owner} onAck={() => void ack("asset", a.id)} />}</div>
            <div className="mt-0.5 text-[11.5px] text-[var(--muted)]" dir="auto">{[a.serial && `الرقم ${a.serial}`, `الحالة ${CONDITION[a.condition]}`, `سُلّم ${day(a.issued_on)}`, a.note].filter(Boolean).join(" · ")}</div>
            {a.returned_on && <div className="mt-0.5 text-[11.5px] text-[var(--muted)]" dir="auto">{[`استُرد ${day(a.returned_on)}`, a.return_condition && `الحالة ${CONDITION[a.return_condition]}`, a.return_note].filter(Boolean).join(" · ")}</div>}
          </div>
        </div>
        {!a.returned_on && onReturnAsset?.(a)}
      </li>)}</ul> : <Empty icon="products" title="لا توجد أصول مسلَّمة" className="!py-6" />}
    </Section>
  </div>;
}
