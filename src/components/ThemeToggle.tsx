"use client";
import { useEffect, useState } from "react";
import { Icon } from "@/components/Icon";

/** Light / dark switch. The choice is per device (localStorage) and applied before first paint by THEME_BOOT (lib/theme-boot). */

export function ThemeToggle({ className = "", label = true }: { className?: string; label?: boolean }) {
  const [dark, setDark] = useState(false);
  useEffect(() => { setDark(document.documentElement.dataset.theme === "dark"); }, []);
  const flip = () => {
    const next = !dark; setDark(next);
    if (next) document.documentElement.dataset.theme = "dark"; else delete document.documentElement.dataset.theme;
    try { localStorage.setItem("es-theme", next ? "dark" : "light"); } catch { /* private mode */ }
  };
  return <button type="button" onClick={flip} aria-pressed={dark} title={dark ? "الوضع الفاتح" : "الوضع الليلي"} className={className}>
    <Icon name={dark ? "sun" : "moon"} size={16} />{label && <span>{dark ? "فاتح" : "ليلي"}</span>}
  </button>;
}
