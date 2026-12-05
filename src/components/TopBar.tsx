"use client";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { Icon } from "@/components/Icon";
import NotificationsBell from "./NotificationsBell";
import { signOut } from "@/lib/sign-out";

/** Desktop top bar: page title, search (command palette for admins, doctors search for reps), bell, one accent action and the account menu. */
export default function TopBar({ title, role, name, email, roleLabel, initials, palette }: { title: string; role: string; name: string; email: string; roleLabel: string; initials: string; palette: boolean }) {
  const router = useRouter();
  const [open, setOpen] = useState(false); const [dark, setDark] = useState(false); const [busy, setBusy] = useState(false);
  const box = useRef<HTMLDivElement>(null), btn = useRef<HTMLButtonElement>(null);
  const isAdmin = role === "admin";
  useEffect(() => { setDark(document.documentElement.dataset.theme === "dark"); }, []);
  useEffect(() => {
    if (!open) return;
    const away = (e: MouseEvent) => { if (!box.current?.contains(e.target as Node)) setOpen(false); };
    const key = (e: KeyboardEvent) => { if (e.key === "Escape") { setOpen(false); btn.current?.focus(); } };
    document.addEventListener("mousedown", away); document.addEventListener("keydown", key);
    return () => { document.removeEventListener("mousedown", away); document.removeEventListener("keydown", key); };
  }, [open]);
  const flipTheme = () => {
    const next = !dark; setDark(next);
    if (next) document.documentElement.dataset.theme = "dark"; else delete document.documentElement.dataset.theme;
    try { localStorage.setItem("es-theme", next ? "dark" : "light"); } catch { /* private mode */ }
  };
  async function logout() {
    setBusy(true);
    try { await signOut(); } finally { router.replace("/login"); router.refresh(); }
  }
  const search = <><Icon name="search" size={18} /><span className="flex-1 truncate text-right">{palette ? "ابحث أو نفّذ إجراءً" : "ابحث عن طبيب أو عيادة"}</span>{palette && <kbd dir="ltr">Ctrl K</kbd>}</>;

  return <header className="es-topbar hidden lg:flex">
    <div className="es-topbar-title min-w-0 flex-1 truncate">{title}</div>
    {palette
      ? <button type="button" onClick={() => window.dispatchEvent(new Event("open-command-palette"))} className="es-search-pill w-[300px] xl:w-[340px]">{search}</button>
      : <Link href="/doctors" className="es-search-pill w-[280px]">{search}</Link>}
    <NotificationsBell variant="bar" />
    <Link href={isAdmin ? "/plans" : "/visits/new"} className="es-btn-accent">{isAdmin ? "خطط الفريق" : "تسجيل زيارة"}<Icon name={isAdmin ? "plans" : "new-visit"} size={18} /></Link>
    <div ref={box} className="relative">
      <button ref={btn} type="button" onClick={() => setOpen((o) => !o)} aria-expanded={open} aria-haspopup="true" aria-label={`الحساب: ${name}`} title={name} className="es-avatar">{initials || "ES"}</button>
      {open && <div className="es-menu" role="group" aria-label="الحساب">
        <div className="px-2.5 pb-2 pt-1.5">
          <div className="truncate text-sm font-semibold text-[var(--ink)]">{name}</div>
          <div className="truncate text-[12px] text-[var(--muted)]">{roleLabel}</div>
          <div className="truncate text-[11px] text-[var(--muted)]" dir="ltr">{email}</div>
        </div>
        <div className="my-1 h-px bg-[var(--border)]" />
        <Link href="/account" onClick={() => setOpen(false)} className="es-menu-item"><Icon name="account" size={18} />الإعدادات وكلمة المرور</Link>
        <button type="button" onClick={flipTheme} aria-pressed={dark} className="es-menu-item"><span aria-hidden className="flex w-[18px] justify-center"><Icon name={dark ? "sun" : "moon"} size={16} /></span>{dark ? "الوضع الفاتح" : "الوضع الليلي"}</button>
        <button type="button" disabled={busy} onClick={() => void logout()} className="es-menu-item text-[var(--danger)] disabled:opacity-60"><span aria-hidden className="w-[18px] text-center">↪</span>{busy ? "جارٍ تسجيل الخروج…" : "تسجيل الخروج"}</button>
      </div>}
    </div>
  </header>;
}
