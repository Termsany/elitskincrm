"use client";
import Link from "next/link";
import { Icon } from "@/components/Icon";

type Item = { href: string; label: string; icon: string };

/**
 * Desktop icon rail: every page shown as a rounded square button (active = accent), labels on hover/focus.
 * The field-work pages first, then a line, then the rest. Buttons shrink on a short screen (see .es-rail-nav) so all fit.
 */
export default function SidebarNav({ primary, more, active }: { primary: Item[]; more: Item[]; active?: string }) {
  const isOn = (href: string) => active === href || (!!active && href !== "/" && href !== "/admin" && active.startsWith(href));
  const btn = (n: Item) => { const on = isOn(n.href);
    return <Link key={n.href + n.label} href={n.href} data-on={on ? "1" : undefined} data-tip={n.label} aria-label={n.label} aria-current={on ? "page" : undefined} className="es-rail-btn">
      <Icon name={n.icon} size={20} />
    </Link>; };
  return <nav aria-label="التنقل الرئيسي" className="es-rail-nav" style={{ "--rail-n": primary.length + more.length } as React.CSSProperties}>
    {primary.map(btn)}
    {more.length > 0 && <span className="es-rail-sep" aria-hidden="true" />}
    {more.map(btn)}
  </nav>;
}
