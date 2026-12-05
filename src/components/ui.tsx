import { Icon } from "./Icon";

/* Shared building blocks of the Elite Skin design (globals.css tokens + es-* classes).
   Everything here follows the theme tokens, so light and dark mode need nothing extra. */

/** Soft tone backgrounds built from the theme tokens, so they follow every accent and dark mode. */
export const TONE = {
  ok: "bg-[var(--accent-soft)] text-[var(--accent-text)]",
  warn: "bg-[color-mix(in_oklab,var(--warn)_14%,var(--surface))] text-[var(--warn)]",
  bad: "bg-[color-mix(in_oklab,var(--danger)_12%,var(--surface))] text-[var(--danger)]",
  mute: "bg-[var(--surface-2)] text-[var(--muted)]",
};
export type Tone = keyof typeof TONE;

/** One-line input / select on a card. */
export const FIELD = "h-11 w-full min-w-0 rounded-2xl bg-[var(--field)] px-3.5 text-sm text-[var(--ink)] outline-none placeholder:text-[var(--muted)] focus:ring-2 focus:ring-[var(--accent-strong)]";
/** Multi-line field (notes). */
export const AREA = "w-full min-w-0 rounded-2xl bg-[var(--field)] px-3.5 py-3 text-sm leading-6 text-[var(--ink)] outline-none placeholder:text-[var(--muted)] focus:ring-2 focus:ring-[var(--accent-strong)]";
/** Field label above an input. */
export const LABEL = "mb-1.5 block text-[12.5px] font-medium text-[var(--ink-soft)]";
/** Row / tile inside a card. */
export const ROW = "rounded-2xl bg-[var(--surface-2)]";

/** Small status pill (tone from TONE). */
export function Pill({ tone = "mute", children, className = "" }: { tone?: Tone; children: React.ReactNode; className?: string }) {
  return <span className={`inline-flex shrink-0 items-center gap-1 rounded-full px-2.5 py-0.5 text-[11.5px] font-medium ${TONE[tone]} ${className}`}>{children}</span>;
}

/** Card heading with an optional count / action on the other side. */
export function CardHead({ title, sub, children, as: H = "h2" }: { title: React.ReactNode; sub?: React.ReactNode; children?: React.ReactNode; as?: "h1" | "h2" | "h3" }) {
  return <div className="mb-3 flex flex-wrap items-center gap-2">
    <div className="min-w-0 flex-1"><H className="es-card-title">{title}</H>{sub && <div className="es-card-sub mt-0.5">{sub}</div>}</div>
    {children}
  </div>;
}

/** Empty or "nothing found" box inside a card. */
export function EmptyBox({ children, action, className = "" }: { children: React.ReactNode; action?: React.ReactNode; className?: string }) {
  return <div className={`rounded-2xl bg-[var(--surface-2)] p-5 text-center text-sm text-[var(--muted)] ${className}`}>{children}{action && <div className="mt-3">{action}</div>}</div>;
}

export function Card({ children, className = "" }: { children: React.ReactNode; className?: string }) {
  return <div className={`es-card ${className}`}>{children}</div>;
}

export function Badge({ children, tone = "neutral" }: { children: React.ReactNode; tone?: "success" | "warn" | "danger" | "neutral" | "info" }) {
  const map: Record<string, Tone> = { success: "ok", warn: "warn", danger: "bad", neutral: "mute", info: "ok" };
  return <Pill tone={map[tone]}>{children}</Pill>;
}

export function Button({ children, variant = "primary", className = "", ...props }: React.ButtonHTMLAttributes<HTMLButtonElement> & { variant?: "primary" | "ghost" | "outline" }) {
  const v = variant === "primary" ? "es-btn-accent" : variant === "outline" ? "es-btn-soft" : "es-btn-soft !bg-transparent hover:!bg-[var(--surface-2)]";
  return <button className={`${v} disabled:pointer-events-none disabled:opacity-50 ${className}`} {...props}>{children}</button>;
}

export function Input(props: React.InputHTMLAttributes<HTMLInputElement>) {
  return <input {...props} className={`${FIELD} ${props.className || ""}`} />;
}

export function Textarea(props: React.TextareaHTMLAttributes<HTMLTextAreaElement>) {
  return <textarea {...props} className={`${AREA} ${props.className || ""}`} />;
}

export function Label({ children, required }: { children: React.ReactNode; required?: boolean }) {
  return <label className="flex items-center gap-1 text-[12.5px] font-medium text-[var(--ink-soft)]">{children}{required && <span className="text-[var(--danger)]">*</span>}</label>;
}

export function Select(props: React.SelectHTMLAttributes<HTMLSelectElement>) {
  return <select {...props} className={`${FIELD} ${props.className || ""}`} />;
}

export function EmptyState({ icon = "empty", title, desc, action }: { icon?: string; title: string; desc?: string; action?: React.ReactNode }) {
  return <div className="flex flex-col items-center px-6 py-10 text-center">
    <div className="grid h-14 w-14 place-items-center rounded-2xl bg-[var(--surface-2)] text-[var(--ink-soft)]"><Icon name={icon} size={26} /></div>
    <div className="mt-4 font-semibold text-[var(--ink)]">{title}</div>
    {desc && <div className="mt-1 max-w-[32ch] text-sm text-[var(--muted)]">{desc}</div>}
    {action && <div className="mt-4">{action}</div>}
  </div>;
}

/** Loading placeholder card. */
export function SkeletonCard({ className = "" }: { className?: string }) {
  return <div className={`es-shimmer h-28 rounded-[24px] ${className}`} />;
}
