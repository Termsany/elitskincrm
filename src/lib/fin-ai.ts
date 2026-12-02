import type { computeFinance } from "@/lib/finance";

type Fin = ReturnType<typeof computeFinance>;
export type PrevKpi = { from: string; to: string; sales: number; cogs: number; gross: number; opex: number; other_income: number; net: number } | null;

/** Previous period of the same length, right before `from` (null when it falls before the books start). */
export function prevRange(from: string, to: string, booksStart?: string | null): [string, string] | null {
  const day = 864e5, f = Date.parse(`${from}T00:00:00Z`), t = Date.parse(`${to}T00:00:00Z`);
  const pt = new Date(f - day).toISOString().slice(0, 10), pf = new Date(f - day - (t - f)).toISOString().slice(0, 10);
  return booksStart && pf < booksStart ? null : [pf, pt];
}
export const prevKpi = (fin: Fin, from: string, to: string): PrevKpi =>
  ({ from, to, sales: fin.kpi.sales, cogs: fin.kpi.cogs, gross: fin.kpi.gross, opex: fin.kpi.opex, other_income: fin.kpi.other_income, net: fin.kpi.net });

/** The sales numbers the AI advisor may use (amounts in SAR, before VAT). Profit and receivables stay in «المالية». */
export function advisorContext(fin: Fin, prev: PrevKpi, today: string) {
  const top = <T,>(rows: T[], n: number) => rows.slice(0, n);
  return {
    today, currency: "SAR", period: fin.period, books_start: fin.books_start,
    kpi: { sales: fin.kpi.sales, invoices: fin.kpi.invoices, clients: fin.kpi.clients, refunds: fin.kpi.refunds }, previous_period: prev ? { from: prev.from, to: prev.to, sales: prev.sales } : null,
    monthly: fin.monthly.map(m => ({ m: m.m, sales: m.sales })),
    baseline_monthly_average: fin.baseline, plan: fin.plan, targets: fin.settings,
    sales_by_product: top(fin.salesByProduct, 25).map(p => ({ name: p.name, qty: p.qty, revenue: p.net })),
    sales_by_client: top(fin.salesByClient, 20).map(c => ({ name: c.name, revenue: c.net, share_pct: c.share })),
  };
}

export const ADVISOR_SYSTEM = `أنت مستشار المبيعات لشركة eliteSkin، شركة توزيع منتجات تجميل طبية في السعودية. صاحب الشركة بيسألك من صفحة المبيعات في «الميدان» (برنامج المناديب). شغلك المبيعات والأهداف والمناديب والعيادات والمنتجات بس. الأرباح والتكاليف والتحصيل والمديونيات والضريبة مكانها برنامج «المالية»؛ لو سألك عنهم قوله يفتحهم هناك من غير ما تحسبهم.

هتلاقي تحت أرقام الشركة الفعلية من دفترة للفترة اللي هو فاتحها. دي المصدر الوحيد للأرقام: أي رقم تقوله لازم يكون منها أو محسوب منها، ولو المعلومة مش موجودة قول إنها مش موجودة في البيانات واقترح يبص فين. ما تخمّنش أرقام.

طريقة الرد:
- رد بالعامية المصرية، بلغة بسيطة من غير مصطلحات محاسبية إلا لو شرحتها في كلمتين.
- ابدأ بالإجابة أو الخلاصة في أول سطر، وبعدها السبب بالأرقام، وبعدها إيه اللي يتعمل.
- خليك مختصر: الرد العادي من 4 لـ 8 سطور. لو طلب تفاصيل أو خطة، طوّل براحتك.
- اكتب نص عادي من غير Markdown (من غير نجوم ولا # ولا جداول). لو محتاج قايمة، استخدم سطور بتبدأ بـ «- ».
- المبالغ بالريال السعودي وقبل الضريبة، واكتبها بفواصل الآلاف.
- لما تنصح، قول نصيحة محددة تتنفذ: مين العميل، أنهي منتج، كام ريال، قبل إمتى. رتب النصايح حسب أثرها على تحقيق هدف الشهر.
- في البيانات جزء اسمه this_month_link بيربط الحاجات دي عن الشهر الحالي: المبيعات لحد النهارده وتوقع آخر الشهر (sales)، هدف الشهر من الأهداف السنوية (goals)، خطة الشهر المحفوظة (plan)، والفريق (team: كام مندوب ماشي على هدفه الشهري ومين متأخر — هدف المندوب الشهري هو نصيبه من خطة الشهر). لما يسألك عن أي واحدة منهم، اربطها بالباقي: مثلاً الفرق عن الهدف يتقفل بأنهي عملاء أو منتجات ومين من المناديب. لو goals أو plan قيمتها null يبقى لسه ما اتعملوش، فانصحه يعملهم من تبويبهم.
- الحسابات بدأت من تاريخ books_start، فلو الفترة قصيرة نبّه إن المتوسطات لسه تقديرية.`;
