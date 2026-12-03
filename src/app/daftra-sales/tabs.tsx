"use client";
import type { Ask, FinData } from "./FinanceHub";
import { sar, num, C, Kpi, Card, ExcelBtn, Bars, MonthChart, Table } from "./kit";

type X = (s: string) => string;
const daftraUrl = (sub: string, id: number) => `https://${sub}.daftra.com/owner/invoices/view/${id}`;

/* ═══════════════ المبيعات ═══════════════ */
export function Sales({ d, pickMonth, x, subdomain, ask }: { d: FinData; pickMonth: (m: string) => void; x: X; subdomain: string; ask: Ask }) {
  const k = d.kpi;
  const products = [...d.salesByProduct].sort((a, b) => b.net - a.net).slice(0, 12);
  return <div className="space-y-4">
    <div className="grid grid-cols-2 gap-3 lg:grid-cols-3">
      <Kpi label="صافي المبيعات" value={sar(k.sales)} sub={`شامل الضريبة ${sar(k.sales_total)}`} icon="sales" color={C.green} />
      <Kpi label="عدد الفواتير" value={num(k.invoices)} sub={`متوسط الفاتورة ${sar(k.invoices ? k.sales / k.invoices : 0)}`} icon="file" color={C.blue} />
      <Kpi label="المرتجعات" value={sar(k.refunds)} sub="شامل الضريبة" icon="repeat" color={C.red} />
    </div>
    <Card title="المبيعات شهر بشهر" right={<ExcelBtn href={x("sales")} label="تقرير المبيعات Excel" />}>
      <MonthChart data={d.monthly} series={[{ key: "sales", label: "مبيعات (قبل الضريبة)", color: C.mint }]} onPick={pickMonth} />
    </Card>
    <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
      <Card title="أكثر المنتجات مبيعاً">
        <Bars onPick={name => { const p = d.salesByProduct.find(x => x.name === name); if (p) ask(`حلّل لي منتج «${name}»: بعتُ منه ${p.qty} وحدة بقيمة ${Math.round(p.net).toLocaleString("en-US")} ريال. كيف أزيد مبيعاته ولمن؟`); }} rows={products.map(p => ({ label: p.name, value: p.net, sub: `${num(p.qty)} وحدة` }))} color={C.mint} />
      </Card>
      <Card title="أكبر العملاء">
        <Bars onPick={name => { const c = d.salesByClient.find(x => x.name === name); if (c) ask(`حلّل لي العميل «${name}»: اشترى بقيمة ${Math.round(c.net).toLocaleString("en-US")} ريال (${c.share}% من مبيعاتي) وآخر فاتورة ${c.last}. هل عليه مديونية؟ وكيف أزيد مبيعاتي له؟`); }} rows={d.salesByClient.slice(0, 12).map(c => ({ label: c.name, value: c.net, sub: `${c.share}% من مبيعاتك · ${c.n} فاتورة · آخر فاتورة ${c.last}` }))} color={C.blue} />
      </Card>
    </div>
    <Card title="فواتير البيع">
      <Table rows={d.sales} rowKey={r => String(r.id)} search={r => `${r.no} ${r.party} ${r.branch}`} initialSort={["date", -1]} cols={[
        { key: "no", label: "رقم", className: "text-right", render: r => <a href={daftraUrl(subdomain, r.id)} target="_blank" rel="noreferrer" onClick={e => e.stopPropagation()} className="font-bold text-[var(--gold)] hover:underline" dir="ltr">{r.no}</a> },
        { key: "date", label: "التاريخ" }, { key: "party", label: "العميل", className: "max-w-64 truncate text-right" },
        { key: "net", label: "الصافي", render: r => <b>{sar(r.net)}</b> }, { key: "total", label: "شامل الضريبة", render: r => sar(r.total) },
      ]} />
    </Card>
  </div>;
}

/* ═══════════════ المنتجات والتسعير ═══════════════ */
