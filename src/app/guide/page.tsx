import Link from "next/link";
import { redirect } from "next/navigation";
import { getCurrentUser } from "@/lib/session";
import { query } from "@/lib/db";
import { AppShell } from "@/components/AppShell";
import { Icon } from "@/components/Icon";
import { INSTALL_STEPS } from "@/lib/device-status";
import { Steps } from "../DeviceSetup";
import PrintButton from "./PrintButton";

type Part = { icon: string; title: string; points: React.ReactNode[] };
const Q = ({ children }: { children: React.ReactNode }) => <b className="font-semibold text-[var(--ink)]">«{children}»</b>;

/** Each part names the screen and the button as they appear in the app. */
const PARTS: Part[] = [
  { icon: "map", title: "ابدأ يومك من العيادة", points: [
    <>افتح <Q>يومي</Q>: تظهر بطاقة <Q>الطبيب التالي</Q> من خطة اليوم.</>,
    <>عند وصولك إلى العيادة اضغط <Q>تسجيل حضور</Q>، فيُسجَّل الوقت والموقع بضغطة واحدة.</>,
    <>لطبيب خارج الخطة اضغط <Q>طبيب آخر</Q>.</>,
  ] },
  { icon: "visits", title: "أكمل الزيارة في اليوم نفسه", points: [
    <>بعد خروجك اضغط <Q>أكمل الزيارة</Q> في <Q>يومي</Q> أو <Q>أكمل</Q> بجوار الطبيب في خطة اليوم.</>,
    <>املأ <Q>المنتجات وتفاعل الطبيب</Q> و<Q>العينات</Q>، ثم <Q>ملاحظات الزيارة</Q> و<Q>الخطوة التالية</Q>، واضغط <Q>حفظ الزيارة</Q>.</>,
    <>يمكنك إملاء الملاحظات بالضغط على الميكروفون.</>,
  ] },
  { icon: "offline", title: "بلا إنترنت؟ تابع عملك", points: [
    <>يفتح التطبيق بلا إنترنت على <Q>يومي</Q> و<Q>تسجيل زيارة</Q> بآخر نسخة حُفظت على جهازك؛ افتحه مرة واحدة يوميًا وأنت متصل لتبقى خطتك وقائمة أطبائك محدّثة.</>,
    <>يُحفظ الحضور والزيارة على الجهاز، ويُرسلان تلقائيًا عند عودة الاتصال.</>,
    <>تظهر عبارة <Q>محفوظ على الجهاز — يُرسل عند عودة الاتصال</Q> حتى يتم الإرسال.</>,
    <>المرفقات لا تُرفع تلقائيًا؛ أضفها لاحقًا من <Q>الزيارات</Q>.</>,
  ] },
  { icon: "calendar", title: "خطة اليوم وخطة الأسبوع", points: [
    <><Q>خطة اليوم</Q> في <Q>يومي</Q> تعرض أطباء اليوم بالترتيب وما أنجزته منها.</>,
    <>من <Q>خطتي</Q> أعدّ خطة الأسبوع القادم (<Q>إنشاء خطة الأسبوع</Q> أو <Q>إكمال من المستحقين</Q>) ثم اضغط <Q>إرسال للاعتماد</Q> قبل بداية الأسبوع يوم الأحد.</>,
    <>من الأربعاء يذكّرك <Q>مطلوب منك</Q> إن لم تُعدّها، ويجهّز لك <Q>جهّزها</Q> مسودة؛ وإن لم تُعدّها تصلك مسودة ظهر الخميس لتراجعها وترسلها.</>,
  ] },
  { icon: "coverage", title: "«هدفي» و«مطلوب منك»", points: [
    <><Q>هدفي</Q>: نسبة ما بلغته من هدف الشهر، ومبيعاتك، والمطلوب يوميًا، وتفصيله حسب المنتج. <Q>التفاصيل</Q> تفتح <Q>مبيعاتي</Q>.</>,
    <><Q>مطلوب منك</Q>: ما يحتاج إجراءك الآن فقط، مثل المهام والمتابعات المستحقة والعهدة بانتظار تأكيدك وأطباء الفئة A المتأخرين. اضغط البند لفتحه.</>,
  ] },
  { icon: "work", title: "الطلبات والإجازات والمصروفات", points: [
    <>من القائمة <Q>المزيد</Q> ← <Q>الطلبات والإجازات</Q>: إجازة، خروج وعودة، سلفة، تعريف بالراتب.</>,
    <><Q>مصروفاتي</Q>: سجّل المصروف وصوّر الإيصال ثم <Q>إرسال للاعتماد</Q>.</>,
    <>يصلك رد الإدارة في الجرس أعلى الشاشة، وفي إشعارات الجوال.</>,
  ] },
];

/**
 * «دليل المندوب»: the rep's day on one page, written against the current screens. A new rep lands here once on his first
 * login (users.onboarded_at); it stays in the menu, and the owner prints it as one A4 page.
 */
export default async function GuidePage({ searchParams }: { searchParams: Promise<{ first?: string }> }) {
  const user = await getCurrentUser();
  if (!user) redirect("/login");
  const rep = user.role === "sales_rep", first = rep && (await searchParams).first === "1";
  if (rep) await query("UPDATE users SET onboarded_at=now() WHERE id=$1 AND onboarded_at IS NULL", [user.id]);
  return <AppShell role={user.role} email={user.email} name={user.name} jobTitle={user.job_title} productName={user.product_name} active="/guide">
    <article className="es-guide mx-auto max-w-4xl space-y-4">
      <header className="es-card es-card-in flex items-start gap-3">
        <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl bg-[var(--accent-soft)] text-[var(--accent-text)]"><Icon name="guide" size={24} /></span>
        <div className="min-w-0 flex-1">
          <h1 className="text-[20px] font-semibold leading-tight text-[var(--ink)]">دليل المندوب</h1>
          <p className="mt-1 text-[13px] leading-6 text-[var(--ink-soft)]">يومك في «الميدان» على صفحة واحدة: من تثبيت التطبيق إلى إرسال خطة الأسبوع.</p>
        </div>
        {!rep && <PrintButton />}
      </header>
      {first && <section className="es-card es-card-in flex flex-wrap items-center gap-3 print:hidden">
        <p className="min-w-0 flex-1 text-[14px] leading-6 text-[var(--ink)]">أهلًا بك. اقرأ هذا الدليل مرة واحدة، وتجده لاحقًا في القائمة باسم «دليل المندوب».</p>
        <Link href="/" className="es-btn-accent">ابدأ يومك</Link>
      </section>}

      <section className="es-card es-card-in" aria-labelledby="g-install">
        <h2 id="g-install" className="flex items-center gap-2 text-[16px] font-semibold text-[var(--ink)]"><Icon name="phone" size={19} className="text-[var(--accent-text)]" />ثبّت التطبيق وفعّل الإشعارات</h2>
        <div className="mt-3 grid gap-4 sm:grid-cols-2">
          <div><h3 className="mb-2 text-[13px] font-semibold text-[var(--muted)]">iPhone</h3><Steps steps={INSTALL_STEPS.ios} icons={["share", "add-home", null]} /></div>
          <div><h3 className="mb-2 text-[13px] font-semibold text-[var(--muted)]">Android</h3><Steps steps={INSTALL_STEPS.android} /></div>
        </div>
        <p className="mt-3 text-[13px] leading-6 text-[var(--ink-soft)]">فعّل الإشعارات من <Q>مطلوب منك</Q> في <Q>يومي</Q>، أو من <Q>الإعدادات</Q> ← <Q>إشعارات الجوال</Q> ← <Q>تفعيل الإشعارات</Q>. على iPhone لا تصل الإشعارات إلا من التطبيق المثبّت.</p>
      </section>

      <div className="grid gap-4 md:grid-cols-2 print:grid-cols-2">
        {PARTS.map((p, i) => <section key={p.title} className="es-card es-card-in" style={{ animationDelay: `${(i + 1) * 40}ms` }}>
          <h2 className="flex items-center gap-2 text-[16px] font-semibold text-[var(--ink)]"><Icon name={p.icon} size={19} className="shrink-0 text-[var(--accent-text)]" />{p.title}</h2>
          <ul className="mt-2.5 space-y-2">{p.points.map((x, k) => <li key={k} className="flex gap-2 text-[13.5px] leading-6 text-[var(--ink-soft)]"><span className="mt-2.5 h-1.5 w-1.5 shrink-0 rounded-full bg-[var(--accent)]" /><span className="min-w-0">{x}</span></li>)}</ul>
        </section>)}
      </div>
    </article>
    {/* the owner prints it as one A4 page: only the guide, light, two columns, smaller type */}
    <style>{`@media print {
  @page { size: A4; margin: 9mm; }
  html, body { background: #fff !important; }
  body * { visibility: hidden; }
  .es-guide, .es-guide * { visibility: visible; }
  .es-guide { position: absolute; inset: 0 auto auto 0; width: 100%; max-width: none; color-scheme: light;
    --surface: #fff; --surface-2: #f1f3f3; --accent: #33b3a6; --accent-text: #13756b; --accent-soft: #d4ece8;
    --ink: #14262a; --ink-soft: #3d4c4f; --muted: #627274; --border: #dce2e2; }
  .es-guide > * + * { margin-top: 8px !important; }
  .es-guide .es-card { background: #fff !important; border: 1px solid #dce2e2; box-shadow: none !important; padding: 10px 12px !important; animation: none !important; break-inside: avoid; }
  .es-guide .grid { gap: 8px !important; }
  .es-guide h1 { font-size: 17px !important; }
  .es-guide h2 { font-size: 13.5px !important; }
  .es-guide li, .es-guide p { font-size: 11px !important; line-height: 1.55 !important; }
  .es-guide ol, .es-guide ul { margin-top: 6px !important; }
  .es-guide .space-y-2 > * + *, .es-guide .space-y-2\\.5 > * + * { margin-top: 3px !important; }
}`}</style>
  </AppShell>;
}
