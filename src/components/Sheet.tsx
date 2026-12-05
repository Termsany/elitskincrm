"use client";
import { useEffect, useRef } from "react";
import { createPortal } from "react-dom";
import { Icon } from "./Icon";
import { TONE } from "./ui";

/** Popup: centered on tablet/desktop, bottom sheet on phones. Title, scrollable body, footer that stays reachable above the keyboard. */
export default function Sheet({ title, onClose, children, footer, wide = false }: { title: string; onClose: () => void; children: React.ReactNode; footer: React.ReactNode; wide?: boolean }) {
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const k = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); };
    window.addEventListener("keydown", k); const prev = document.body.style.overflow; document.body.style.overflow = "hidden";
    box.current?.querySelector<HTMLElement>("textarea, input, select")?.focus({ preventScroll: true });
    return () => { window.removeEventListener("keydown", k); document.body.style.overflow = prev; };
  }, [onClose]);
  return createPortal(<div className="fixed inset-0 z-[80] flex items-end justify-center md:items-center md:p-6" role="dialog" aria-modal="true" aria-label={title} dir="rtl">
    <button type="button" aria-label="إغلاق" onClick={onClose} className="sh-fade absolute inset-0 bg-[color-mix(in_oklab,var(--ink)_40%,transparent)] backdrop-blur-[2px]" />
    <div ref={box} className={`sh-pop relative flex max-h-[92dvh] w-full flex-col rounded-t-[24px] bg-[var(--surface)] shadow-[0_24px_48px_-16px_rgba(16,40,44,.28)] md:rounded-[24px] ${wide ? "md:max-w-2xl" : "md:max-w-lg"}`} style={{ paddingBottom: "env(safe-area-inset-bottom)" }}>
      <span className="mx-auto mt-2.5 h-1.5 w-10 rounded-full bg-[var(--surface-3)] md:hidden" />
      <div className="flex items-center justify-between gap-3 px-5 pb-2 pt-3 md:pt-5">
        <h2 className="es-card-title !text-[17px]">{title}</h2>
        <button type="button" onClick={onClose} aria-label="إغلاق" className="es-iconbtn"><Icon name="x" size={18} /></button>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-5 pb-4">{children}</div>
      <div className="sticky bottom-0 flex gap-2 bg-[var(--surface)] px-5 py-3">{footer}</div>
    </div>
    <style>{`@media (prefers-reduced-motion:no-preference){@keyframes sh-up{from{transform:translateY(100%)}to{transform:none}}@keyframes sh-in{from{opacity:0;transform:scale(.97) translateY(6px)}to{opacity:1;transform:none}}@keyframes sh-f{from{opacity:0}to{opacity:1}}
      .sh-pop{animation:sh-up .22s cubic-bezier(.2,.8,.2,1) both}@media (min-width:768px){.sh-pop{animation:sh-in .2s cubic-bezier(.2,.8,.2,1) both}}.sh-fade{animation:sh-f .18s ease-out both}}`}</style>
  </div>, document.body);
}

/** A labelled field with its error right under it. */
export function Field({ label, error, hint, children }: { label: string; error?: string; hint?: string; children: React.ReactNode }) {
  return <label className="block"><span className="mb-1.5 block text-[12.5px] font-medium text-[var(--ink-soft)]">{label}</span>{children}
    {error ? <span role="alert" className="mt-1 block text-[12.5px] font-medium text-[var(--danger)]">{error}</span> : hint ? <span className="mt-1 block text-[12px] text-[var(--muted)]">{hint}</span> : null}</label>;
}
export const fieldCls = "w-full min-w-0 rounded-2xl bg-[var(--field)] px-3.5 py-3 text-[15px] text-[var(--ink)] outline-none placeholder:text-[var(--muted)] focus:ring-2 focus:ring-[var(--accent-strong)] aria-[invalid=true]:ring-2 aria-[invalid=true]:ring-[var(--danger)]";
export const btnPrimary = "es-btn-accent min-h-12 disabled:opacity-50";
export const btnSoft = "es-btn-soft min-h-12 disabled:opacity-50";
export const btnGhost = "min-h-11 rounded-2xl px-4 text-[14px] font-medium text-[var(--muted)] transition hover:bg-[var(--surface-2)] hover:text-[var(--ink)]";
export function FailBox({ text }: { text: string }) {
  return text ? <div role="alert" className={`mt-4 flex items-start gap-2 rounded-2xl p-3 text-[13.5px] font-medium ${TONE.bad}`}><Icon name="warn" size={16} className="mt-0.5 shrink-0" />{text}</div> : null;
}
