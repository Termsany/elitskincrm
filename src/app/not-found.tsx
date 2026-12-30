import Link from "next/link";
import { Logo } from "@/components/Logo";

export const metadata = { title: "الصفحة غير موجودة · eliteSkin" };

/** A wrong or old address: say so in Arabic and offer the way back. «/» sends each role to its own home. */
export default function NotFound() {
  return <main dir="rtl" className="flex min-h-screen flex-col items-center justify-center gap-5 bg-[var(--page)] p-6 text-center text-[var(--ink)]">
    <Logo variant="lockup" tone="onLight" markSize={40} className="es-on-light-only" /><Logo variant="lockup" tone="onDark" markSize={40} className="es-on-dark-only" />
    <div className="max-w-md">
      <h1 className="font-[family-name:var(--font-display)] text-[24px] font-semibold">الصفحة غير موجودة</h1>
      <p className="mt-2 text-[15.5px] leading-7 text-[var(--ink-soft)]">العنوان الذي فتحته غير صحيح، أو أن الصفحة نُقلت. لم يُحذف شيء من بياناتك.</p>
    </div>
    <div className="flex flex-wrap justify-center gap-2.5">
      <Link href="/" className="es-btn-accent">العودة إلى الرئيسية</Link>
      <Link href="/doctors" className="es-btn-soft">الأطباء والعيادات</Link>
    </div>
  </main>;
}
