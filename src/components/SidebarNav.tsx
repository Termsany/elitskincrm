"use client";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { Icon } from "@/components/Icon";

type Item = { href: string; label: string; icon: string };

/** Desktop icon rail: rounded square buttons (active = accent), labels on hover/focus, and «المزيد» as a labelled flyout. */
export default function SidebarNav({ primary, more, active }: { primary: Item[]; more: Item[]; active?: string }) {
  const isOn = (href: string) => active === href || (!!active && href !== "/" && href !== "/admin" && active.startsWith(href));
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null), btn = useRef<HTMLButtonElement>(null);
  const moreOn = more.some((n) => isOn(n.href));

  useEffect(() => {
    if (!open) return;
    const away = (e: MouseEvent) => { if (!box.current?.contains(e.target as Node)) setOpen(false); };
    const key = (e: KeyboardEvent) => { if (e.key === "Escape") { setOpen(false); btn.current?.focus(); } };
    document.addEventListener("mousedown", away); document.addEventListener("keydown", key);
    box.current?.querySelector<HTMLElement>(".es-rail-more a")?.focus();
    return () => { document.removeEventListener("mousedown", away); document.removeEventListener("keydown", key); };
  }, [open]);

  return <nav aria-label="التنقل الرئيسي" className="es-rail-nav">
    {primary.map((n) => {
      const on = isOn(n.href);
      return <Link key={n.href} href={n.href} data-on={on ? "1" : undefined} data-tip={n.label} aria-label={n.label} aria-current={on ? "page" : undefined} className="es-rail-btn">
        <Icon name={n.icon} size={21} />
      </Link>;
    })}
    {more.length > 0 && <>
      <span className="es-rail-sep" aria-hidden="true" />
      <div ref={box} className="relative">
        <button ref={btn} type="button" onClick={() => setOpen((o) => !o)} aria-expanded={open} aria-haspopup="true" aria-label="المزيد" data-tip={open ? undefined : "المزيد"} data-group-on={moreOn ? "1" : undefined} className="es-rail-btn">
          <Icon name="more" size={21} />
        </button>
        {open && <div className="es-rail-more" role="group" aria-label="المزيد">
          {more.map((n) => <Link key={n.href} href={n.href} onClick={() => setOpen(false)} aria-current={isOn(n.href) ? "page" : undefined}>
            <span className="es-ib"><Icon name={n.icon} size={18} /></span><span className="min-w-0 flex-1 truncate">{n.label}</span>
          </Link>)}
        </div>}
      </div>
    </>}
  </nav>;
}
