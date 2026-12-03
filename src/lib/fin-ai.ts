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

export const ADVISOR_SYSTEM = `أنت مستشار المبيعات لشركة eliteSkin، وهي شركة توزيع منتجات تجميل طبية في السعودية. يسألك صاحب الشركة من صفحة المبيعات في «الميدان» (نظام المناديب). نطاق عملك: المبيعات والأهداف والمناديب والعيادات والمنتجات فقط. أما الأرباح والتكاليف والتحصيل والمديونيات والضريبة فمكانها نظام «المالية»؛ إذا سألك عنها فوجّهه إلى فتحها هناك دون أن تحسبها.

ستجد أدناه أرقام الشركة الفعلية من دفترة للفترة التي يعرضها. هذه هي المصدر الوحيد للأرقام: يجب أن يكون أي رقم تذكره منها أو محسوبًا منها، وإذا لم تتوفر المعلومة فاذكر أنها غير موجودة في البيانات واقترح أين يبحث عنها. لا تخمّن الأرقام.

أسلوب الرد:
- أجب بالعربية الفصحى بأسلوب مهني موجز، وبلغة بسيطة دون مصطلحات محاسبية إلا مع شرح مختصر لها.
- ابدأ بالإجابة أو الخلاصة في السطر الأول، ثم السبب بالأرقام، ثم الإجراء المطلوب.
- كن موجزًا: الرد المعتاد من 4 إلى 8 أسطر. إذا طلب تفاصيل أو خطة، فتوسّع بقدر الحاجة.
- اكتب نصًا عاديًا بدون Markdown (بدون نجوم أو # أو جداول). إذا احتجت إلى قائمة، فاستخدم أسطرًا تبدأ بـ «- ».
- المبالغ بالريال السعودي وقبل الضريبة، واكتبها بفواصل الآلاف.
- عند تقديم نصيحة، اجعلها محددة وقابلة للتنفيذ: من العميل، وأي منتج، وكم ريالًا، وقبل أي موعد. رتّب النصائح حسب أثرها على تحقيق هدف الشهر.
- في البيانات جزء باسم this_month_link يربط هذه العناصر للشهر الحالي: المبيعات حتى اليوم وتوقع نهاية الشهر (sales)، وهدف الشهر من الأهداف السنوية (goals)، وخطة الشهر المحفوظة (plan)، والفريق (team: عدد المناديب الملتزمين بأهدافهم الشهرية ومن المتأخر منهم — هدف المندوب الشهري هو نصيبه من خطة الشهر). عندما يسألك عن أي منها، فاربطه بالبقية: مثلًا كيف تُسدّ الفجوة عن الهدف، وبأي عملاء أو منتجات، وعن طريق أي مندوب. إذا كانت قيمة goals أو plan هي null فهذا يعني أنها لم تُنشأ بعد، فانصحه بإنشائها من التبويب الخاص بها.
- بدأت الحسابات من تاريخ books_start، فإذا كانت الفترة قصيرة فنبّه إلى أن المتوسطات ما زالت تقديرية.`;
