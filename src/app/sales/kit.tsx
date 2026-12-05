"use client";
import { useState } from "react";
import { Section } from "@/components/ui";

import { sar } from "@/lib/fmt";
export { sar };

/** Small "?" that explains a term in plain words. */
function Hint({ text }: { text: string }) {
  const [o, setO] = useState(false);
  return <span className="relative inline-flex align-middle"><button type="button" onClick={e => { e.stopPropagation(); setO(!o); }} onBlur={() => setO(false)} aria-label="شرح" className="ms-1.5 grid h-5 w-5 place-items-center rounded-full bg-[var(--surface-2)] text-[11px] font-semibold text-[var(--muted)] hover:text-[var(--ink)]">؟</button>
    {o && <span className="absolute right-0 top-7 z-40 w-64 max-w-[calc(100vw-48px)] rounded-2xl bg-[var(--ink)] p-3 text-[12px] font-normal leading-5 text-[var(--page)]">{text}</span>}</span>;
}

/** A titled card (the customer and branch links, the AI advisor). */
export function Card({ title, hint, right, children, className = "" }: { title?: string; hint?: string; right?: React.ReactNode; children: React.ReactNode; className?: string }) {
  return <Section as="h3" title={title ? <>{title}{hint && <Hint text={hint} />}</> : undefined} actions={right} className={className}>{children}</Section>;
}
