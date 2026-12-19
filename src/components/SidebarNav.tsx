"use client";
import Link from "next/link";
import { Icon } from "@/components/Icon";

type Item = { href: string; label: string; icon: string };

/** Shorter names for the narrow iPad-portrait rail, where the name sits under the icon. */
const SHORT: Record<string, string> = {
  "الأطباء والعيادات": "الأطباء", "مكتبة المستندات": "المكتبة", "الطلبات والإجازات": "الطلبات", "دليل المندوب": "الدليل", "صحة النظام": "النظام",
};

/**
 * Desktop sidebar: every page as a row with its icon and its name (active = accent).
 * The field-work pages first, then a line, then the rest. Rows get shorter on a short screen (see .es-rail-nav) so all fit.
 */
export default function SidebarNav({ primary, more, active }: { primary: Item[]; more: Item[]; active?: string }) {
  const isOn = (href: string) => active === href || (!!active && href !== "/" && href !== "/admin" && active.startsWith(href));
  const row = (n: Item) => { const on = isOn(n.href);
    return <Link key={n.href + n.label} href={n.href} data-on={on ? "1" : undefined} aria-current={on ? "page" : undefined} aria-label={n.label} className="es-side-link">
      <Icon name={n.icon} size={22} /><span className="truncate es-side-full">{n.label}</span><span className="es-side-short" aria-hidden="true">{SHORT[n.label] ?? n.label}</span>
    </Link>; };
  return <nav aria-label="التنقل الرئيسي" className="es-rail-nav" style={{ "--rail-n": primary.length + more.length } as React.CSSProperties}>
    {primary.map(row)}
    {more.length > 0 && <span className="es-rail-sep" aria-hidden="true" />}
    {more.map(row)}
  </nav>;
}
