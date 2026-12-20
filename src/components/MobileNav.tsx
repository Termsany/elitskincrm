"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { dashboardMobileLinks } from "@/lib/dashboard-workspace";
import NotificationsBell from "./NotificationsBell";
import { signOut } from "@/lib/sign-out";
import { Icon } from "@/components/Icon";
import { Logo, BrandMark, Wordmark } from "@/components/Logo";

type Item = { href: string; label: string; icon: string };

export default function MobileNav({ items, active, name, role }: { items: Item[]; active?: string; name: string; role: string }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [loggingOut, setLoggingOut] = useState(false);
  const isAdmin = role === "admin";
  const primaryItems = dashboardMobileLinks(isAdmin ? "admin" : "sales_rep");
  const isOn = (href: string) => active === href || (href !== "/" && href !== "/admin" && !!active && active.startsWith(href));

  async function logout() {
    setLoggingOut(true);
    const r = await signOut().catch(() => ({ serverEnded: false, localCleared: false }));
    // not ended on the server: stay here — the sign-out notice (SignOutPending) covers the app until it is
    if (r.serverEnded) { router.replace("/login"); router.refresh(); } else { setLoggingOut(false); setOpen(false); }
  }

  return <>
    <header className="es-safe-top es-mhead md:hidden">
      <button type="button" aria-label="فتح قائمة التنقل" aria-expanded={open} onClick={() => setOpen(true)} className="es-iconbtn h-11 w-11 rounded-[14px]"><Icon name="more" size={21} /></button>
      <Link href={isAdmin ? "/admin" : "/"} aria-label="eliteSkin — الرئيسية" className="min-w-0 flex-1 text-center">
        <span dir="ltr" className="inline-flex items-center justify-center gap-1.5"><BrandMark size={24} /><Wordmark height={16} tone="onLight" className="es-on-light-only" /><Wordmark height={16} tone="onDark" className="es-on-dark-only" /></span>
        <span className="block truncate text-[10.5px] text-[var(--muted)]">{name}</span>
      </Link>
      <div className="flex shrink-0 items-center gap-1"><NotificationsBell variant="mobile" /></div>
    </header>

    <nav aria-label="التنقل السريع" className="es-tabbar md:hidden">
      {primaryItems.map((item) => {
        const current = item.href !== "#more" && isOn(item.href);
        if (item.href === "#more") {
          return <button key={item.href} type="button" aria-label={item.label} aria-expanded={open} onClick={() => setOpen(true)} className="es-tab focus-visible:outline-dashed"><Icon name={item.icon} size={22} /><span className="es-tab-label">{item.label}</span></button>;
        }
        if (item.primary) {
          return <Link key={item.href} href={item.href} aria-label={item.label} className="es-tab es-tab-main focus-visible:outline-dashed">
            <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" aria-hidden="true"><path d="M12 5v14M5 12h14" /></svg>
            <span className="es-tab-label">{item.label}</span>
          </Link>;
        }
        return <Link key={item.href} href={item.href} aria-label={item.label} aria-current={current ? "page" : undefined} className="es-tab focus-visible:outline-dashed">
          <Icon name={item.icon} size={22} /><span className="es-tab-label">{item.label}</span>
        </Link>;
      })}
    </nav>

    {open && <div className="fixed inset-0 z-[70] md:hidden" role="dialog" aria-modal="true" aria-label="قائمة التنقل">
      <button type="button" aria-label="إغلاق قائمة التنقل" className="es-fade absolute inset-0 bg-black/40 backdrop-blur-[2px]" onClick={() => setOpen(false)} />
      <aside className="es-drawer absolute inset-y-0 right-0 flex w-[min(86vw,360px)] flex-col overflow-y-auto rounded-l-[28px] bg-[var(--surface)] p-4 text-[var(--ink)] sm:p-5">
        <div className="flex items-center justify-between pb-3">
          <div className="min-w-0"><Logo variant="lockup" tone="onLight" markSize={34} className="es-on-light-only" /><Logo variant="lockup" tone="onDark" markSize={34} className="es-on-dark-only" /></div>
          <button type="button" aria-label="إغلاق القائمة" onClick={() => setOpen(false)} className="es-iconbtn h-11 w-11 rounded-[14px]"><Icon name="x" size={20} /></button>
        </div>
        <nav aria-label="التنقل الرئيسي" className="es-nav mt-2 flex flex-col gap-1">
          {items.map((item, k) => <Link key={item.href} href={item.href} onClick={() => setOpen(false)} data-on={isOn(item.href) ? "1" : undefined} aria-current={isOn(item.href) ? "page" : undefined} style={{ animationDelay: `${k * 30}ms` }} className="es-link es-stagger"><span className="es-ibox"><Icon name={item.icon} size={20} /></span><span className="es-label">{item.label}</span></Link>)}
        </nav>
        <div className="mt-auto flex flex-col gap-2 pt-4">
          <button type="button" disabled={loggingOut} onClick={() => void logout()} className="flex min-h-12 w-full items-center justify-center gap-2 rounded-[14px] bg-[var(--surface-2)] px-4 text-sm font-semibold text-[var(--danger)] disabled:opacity-60">{loggingOut ? "جارٍ تسجيل الخروج…" : "تسجيل الخروج"}<span aria-hidden="true">↪</span></button>
        </div>
      </aside>
    </div>}
  </>;
}
