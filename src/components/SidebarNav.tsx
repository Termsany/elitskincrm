"use client";
import Link from "next/link";
import { useState } from "react";
import { Icon } from "@/components/Icon";

type Item = { href: string; label: string; icon: string };

/** Shorter names for the narrow iPad-portrait rail, where the name sits under the icon. */
const SHORT: Record<string, string> = {
  "الأطباء والعيادات": "الأطباء", "مكتبة المستندات": "المكتبة", "الطلبات والإجازات": "الطلبات", "دليل المندوب": "الدليل", "صحة النظام": "النظام",
  "متابعة الفريق": "الفريق", "القرارات والمهام": "القرارات", "ملفات المناديب": "المناديب", "مراجعة الأسبوع": "الأسبوع", "ملخص الإدارة": "الملخص", "مهامي وطلباتي": "مهامي", "ذكاء الأعمال": "التحليلات",
};

/**
 * Desktop sidebar: every page as a row with its icon and its name (active = accent).
 * The field-work pages first, then a line, then the rest; with `fold` the rest sits behind «المزيد», which starts open
 * when the current page is one of them. Rows get shorter on a short screen (see .es-rail-nav) so all fit.
 */
export default function SidebarNav({ primary, more, active, fold = false }: { primary: Item[]; more: Item[]; active?: string; fold?: boolean }) {
  const isOn = (href: string) => active === href || (!!active && href !== "/" && href !== "/admin" && active.startsWith(href));
  const [open, setOpen] = useState(() => more.some(n => isOn(n.href)));
  const shown = !fold || open ? more : [];
  const row = (n: Item) => { const on = isOn(n.href);
    return <Link key={n.href + n.label} href={n.href} data-on={on ? "1" : undefined} aria-current={on ? "page" : undefined} aria-label={n.label} className="es-side-link">
      <Icon name={n.icon} size={22} /><span className="truncate es-side-full">{n.label}</span><span className="es-side-short" aria-hidden="true">{SHORT[n.label] ?? n.label}</span>
    </Link>; };
  return <nav aria-label="التنقل الرئيسي" className="es-rail-nav" style={{ "--rail-n": primary.length + (fold ? 1 : 0) + shown.length } as React.CSSProperties}>
    {primary.map(row)}
    {more.length > 0 && <span className="es-rail-sep" aria-hidden="true" />}
    {fold && more.length > 0 && <button type="button" aria-expanded={open} aria-controls="rail-more" onClick={() => setOpen(!open)} className="es-side-link">
      <Icon name="more" size={22} /><span className="es-side-full">المزيد</span><span className="es-side-short" aria-hidden="true">المزيد</span><Icon name="chevron-left" size={16} className={`es-side-full ms-auto transition ${open ? "rotate-90" : "-rotate-90"}`} />
    </button>}
    <div id="rail-more" className="contents">{shown.map(row)}</div>
  </nav>;
}
