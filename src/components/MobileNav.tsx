"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { dashboardMobileLinks } from "@/lib/dashboard-workspace";
import NotificationsBell from "./NotificationsBell";
import { signOut } from "@/lib/sign-out";
import { Icon } from "@/components/Icon";
import { Logo, BrandMark, Wordmark } from "@/components/Logo";

type Item = { href: string; label: string; icon: string };

/**
 * The phone's header and bottom bar. The bar names each of its five places; «المزيد» opens the whole menu and stays lit
 * while the open page is one of the menu's. The header shows where you are and holds search.
 */
export default function MobileNav({ items, active, name, role, manager = false, title = "", home }: { items: Item[]; active?: string; name: string; role: string; manager?: boolean; title?: string; home: string }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [loggingOut, setLoggingOut] = useState(false);
  const isAdmin = role === "admin";
  const primaryItems = dashboardMobileLinks(manager ? "manager" : isAdmin ? "admin" : "sales_rep");
  const isOn = (href: string) => active === href || (href !== "/" && href !== "/admin" && !!active && active.startsWith(href));

  const inBar = primaryItems.some((x) => x.href !== "#more" && isOn(x.href));
  // the menu is a dialog: focus goes in, Tab stays in, Escape closes, and focus returns to the button that opened it
  const drawer = useRef<HTMLElement>(null), opener = useRef<HTMLElement | null>(null);
  useEffect(() => {
    if (!open) return;
    opener.current = document.activeElement as HTMLElement | null;
    const box = drawer.current, stops = () => [...(box?.querySelectorAll<HTMLElement>("a[href], button:not([disabled])") ?? [])];
    stops()[0]?.focus({ preventScroll: true });
    const key = (e: KeyboardEvent) => {
      if (e.key === "Escape") { setOpen(false); return; }
      if (e.key !== "Tab") return;
      const s = stops(), first = s[0], last = s[s.length - 1];
      if (!first) return;
      if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
      else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
    };
    const scroll = document.body.style.overflow; document.body.style.overflow = "hidden";
    document.addEventListener("keydown", key);
    return () => { document.removeEventListener("keydown", key); document.body.style.overflow = scroll; opener.current?.focus({ preventScroll: true }); };
  }, [open]);

  async function logout() {
    setLoggingOut(true);
    const r = await signOut().catch(() => ({ serverEnded: false, localCleared: false }));
    // not ended on the server: stay here — the sign-out notice (SignOutPending) covers the app until it is
    if (r.serverEnded) { router.replace("/login"); router.refresh(); } else { setLoggingOut(false); setOpen(false); }
  }

  return <>
    <header className="es-safe-top es-mhead md:hidden">
      {isAdmin
        ? <button type="button" aria-label="بحث" onClick={() => window.dispatchEvent(new Event("open-command-palette"))} className="es-iconbtn h-11 w-11 rounded-[14px]"><Icon name="search" size={21} /></button>
        : <Link href="/doctors" aria-label="ابحث عن طبيب أو عيادة" className="es-iconbtn h-11 w-11 rounded-[14px]"><Icon name="search" size={21} /></Link>}
      <Link href={home} aria-label="eliteSkin — الرئيسية" className="min-w-0 flex-1 text-center">
        <span dir="ltr" className="inline-flex items-center justify-center gap-1.5"><BrandMark size={24} /><Wordmark height={16} tone="onLight" className="es-on-light-only" /><Wordmark height={16} tone="onDark" className="es-on-dark-only" /></span>
        <span className="block truncate text-[12.5px] font-semibold text-[var(--ink-soft)]">{title || name}</span>
      </Link>
      <div className="flex shrink-0 items-center gap-1"><NotificationsBell variant="mobile" /></div>
    </header>

    <nav aria-label="التنقل السريع" className="es-tabbar md:hidden">
      {primaryItems.map((item) => {
        const current = item.href !== "#more" && isOn(item.href);
        if (item.href === "#more") {
          return <button key={item.href} type="button" aria-label={item.label} aria-expanded={open} data-on={!inBar && !!active ? "1" : undefined} onClick={() => setOpen(true)} className="es-tab focus-visible:outline-dashed"><Icon name={item.icon} size={22} /><span className="es-tab-label">{item.label}</span></button>;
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
      <aside ref={drawer} className="es-drawer absolute inset-y-0 right-0 flex w-[min(86vw,360px)] flex-col overflow-y-auto rounded-l-[28px] bg-[var(--surface)] p-4 text-[var(--ink)] sm:p-5">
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
