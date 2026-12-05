import { Icon } from "./Icon";

/* The one design kit of «الميدان»: class strings and small building blocks on the globals.css tokens and es-* classes.
   No "use client": the constants are read by server pages too. Everything follows the theme tokens,
   so light and dark mode need nothing extra. */

/** Soft tone backgrounds built from the theme tokens, so they follow every accent and dark mode. */
export const TONE = {
  ok: "bg-[var(--accent-soft)] text-[var(--accent-text)]",
  warn: "bg-[color-mix(in_oklab,var(--warn)_14%,var(--surface))] text-[var(--warn)]",
  bad: "bg-[color-mix(in_oklab,var(--danger)_12%,var(--surface))] text-[var(--danger)]",
  mute: "bg-[var(--surface-2)] text-[var(--muted)]",
};
export type Tone = keyof typeof TONE;

/** Text colour only, for numbers and short labels. */
export const INK = { ok: "text-[var(--accent-text)]", warn: "text-[var(--warn)]", bad: "text-[var(--danger)]", mute: "text-[var(--muted)]" } as const;

/** Chart colours: one accent family plus the two status colours. */
export const CHART = { main: "var(--accent-strong)", soft: "var(--accent)", alt: "var(--ink-soft)", mute: "var(--bar)", bad: "var(--danger)", warn: "var(--warn)" };

const RING = "outline-none placeholder:text-[var(--muted)] focus:ring-2 focus:ring-[var(--accent-strong)] disabled:opacity-60";
/** Form field (input / select). */
export const FIELD = `h-11 w-full min-w-0 rounded-2xl bg-[var(--field)] px-3.5 text-sm text-[var(--ink)] ${RING}`;
/** Compact field for filters and table cells. */
export const FIELD_SM = `h-9 min-w-0 rounded-xl bg-[var(--field)] px-2.5 text-[13px] text-[var(--ink)] ${RING}`;
/** Multi-line field (notes). */
export const AREA = `w-full min-w-0 resize-y rounded-2xl bg-[var(--field)] px-3.5 py-2.5 text-sm leading-6 text-[var(--ink)] ${RING}`;
/** Field caption above an input. */
export const LABEL = "mb-1.5 block text-[12px] text-[var(--muted)]";
/** Small action buttons. */
export const BTN_SM = "inline-flex h-9 shrink-0 items-center justify-center gap-1.5 rounded-xl px-3 text-[13px] font-medium transition disabled:opacity-50";
export const SOFT_SM = `${BTN_SM} bg-[var(--surface-2)] text-[var(--ink)] hover:bg-[var(--surface-3)]`;
export const ACCENT_SM = `${BTN_SM} bg-[var(--accent)] font-semibold text-[var(--accent-ink)] hover:brightness-105`;
export const DANGER_SM = `${BTN_SM} ${TONE.bad} hover:brightness-95`;
/** A row inside a card (list item on the inset surface). */
export const ROW = "rounded-2xl bg-[var(--surface-2)] p-3";
/** Table head / cells. */
export const TH = "whitespace-nowrap px-2.5 py-2 text-[11.5px] font-medium text-[var(--muted)]";
export const TD = "px-2.5 py-2.5";
/** Modal backdrop (bottom sheet on phones, centred dialog from sm) and its panel. */
export const OVERLAY = "fixed inset-0 flex items-end justify-center bg-[color-mix(in_oklab,var(--ink)_32%,transparent)] backdrop-blur-[2px] sm:items-center sm:p-4";
export const SHEET = "es-card-in max-h-[92vh] w-full overflow-auto rounded-t-[28px] bg-[var(--page)] p-5 sm:rounded-[28px]";
/** Segmented two/three-way switch inside a field-coloured track; the active option uses aria-pressed. */
export const SEG = "flex h-11 gap-1 rounded-2xl bg-[var(--surface-2)] p-1 text-[13px] font-medium";
export const SEG_BTN = "flex flex-1 items-center justify-center gap-1.5 rounded-xl text-[var(--muted)] transition aria-pressed:bg-[var(--surface)] aria-pressed:text-[var(--ink)]";

/** Card header: title, optional line under it and actions at the end. */
export function Head({ title, sub, children, as: H = "h2", className = "" }: { title: React.ReactNode; sub?: React.ReactNode; children?: React.ReactNode; as?: "h1" | "h2" | "h3"; className?: string }) {
  return <div className={`flex flex-wrap items-center gap-2 ${className}`}>
    <div className="min-w-0 flex-1"><H className="es-card-title">{title}</H>{sub && <div className="es-card-sub mt-0.5">{sub}</div>}</div>
    {children}
  </div>;
}

/** A plain card section with a header. */
export function Section({ title, sub, actions, children, className = "", id, as }: { title?: React.ReactNode; sub?: React.ReactNode; actions?: React.ReactNode; children: React.ReactNode; className?: string; id?: string; as?: "h2" | "h3" }) {
  return <section id={id} className={`es-card min-w-0 ${className}`}>
    {(title || actions) && <Head title={title} sub={sub} as={as} className="mb-4">{actions}</Head>}
    {children}
  </section>;
}

/** Small rounded status label. */
export function Pill({ tone = "mute", children, className = "" }: { tone?: Tone; children: React.ReactNode; className?: string }) {
  return <span className={`inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-full px-2.5 py-0.5 text-[11.5px] font-medium ${TONE[tone]} ${className}`}>{children}</span>;
}

/** A one-line notice (sync state, a missing setting, a warning). */
export function Note({ tone = "mute", children, className = "" }: { tone?: Tone; children: React.ReactNode; className?: string }) {
  return <div role={tone === "bad" ? "alert" : undefined} className={`rounded-2xl px-4 py-3 text-[13px] leading-6 ${TONE[tone]} ${className}`}>{children}</div>;
}

/** Empty state: an icon in a soft square, one line and an optional action under it. */
export function Empty({ icon = "empty", title, children, className = "" }: { icon?: string; title: React.ReactNode; children?: React.ReactNode; className?: string }) {
  return <div className={`flex flex-col items-center gap-3 px-4 py-10 text-center ${className}`}>
    <span className="grid h-14 w-14 place-items-center rounded-[18px] bg-[var(--surface-2)] text-[var(--muted)]"><Icon name={icon} size={24} /></span>
    <p className="max-w-[34ch] text-sm text-[var(--muted)]">{title}</p>
    {children}
  </div>;
}

/** Loading placeholders. */
export function Shimmer({ n = 3, h = "h-24", className = "" }: { n?: number; h?: string; className?: string }) {
  return <div className={`space-y-3 ${className}`} aria-busy="true">{Array.from({ length: n }, (_, i) => <div key={i} className={`es-shimmer ${h} rounded-[24px]`} />)}</div>;
}

/** A labelled number with its unit and a line under it. */
export function Stat({ label, value, unit, sub, tone, size = "md" }: { label: React.ReactNode; value: React.ReactNode; unit?: string; sub?: React.ReactNode; tone?: keyof typeof INK; size?: "md" | "fit" }) {
  return <div className="min-w-0"><div className="truncate text-[12px] text-[var(--muted)]">{label}</div>
    <div className="flex min-w-0 items-baseline"><span className={`es-num ${size === "fit" ? "es-num-fit" : "es-num-md"} truncate ${tone ? INK[tone] : ""}`}>{value}</span>{unit && <span className="es-unit">{unit}</span>}</div>
    {sub && <div className="mt-0.5 truncate text-[11.5px] tabular-nums text-[var(--muted)]">{sub}</div>}</div>;
}

/** Page title above the cards: shown on phones only (the desktop top bar already names the page);
 *  the line under it and the actions stay visible on every width. */
export function PageTitle({ children, sub, actions }: { children: React.ReactNode; sub?: React.ReactNode; actions?: React.ReactNode }) {
  const bare = !actions && !sub;
  return <div className={`mb-4 flex flex-wrap items-center gap-2 ${bare ? "lg:sr-only" : ""}`}>
    <div className="min-w-0 flex-1"><h1 className="text-[22px] font-semibold leading-tight tracking-tight text-[var(--ink)] lg:sr-only">{children}</h1>{sub && <div className="mt-1 text-[12.5px] text-[var(--muted)] lg:mt-0">{sub}</div>}</div>
    {actions}
  </div>;
}

/** Thin progress line: `value` in percent (0–100), or `value` of `max` (then it is labelled "value من max"). */
export function Track({ value, max, tone }: { value: number; max?: number; tone?: Tone }) {
  const p = max === undefined ? value : max ? value / max * 100 : 0;
  const c = tone === "bad" ? "var(--danger)" : tone === "warn" ? "var(--warn)" : tone === "mute" ? "var(--bar)" : undefined;
  return <div className="es-track" {...(max !== undefined ? { role: "img", "aria-label": `${value} من ${max}` } : {})}><i style={{ width: `${Math.max(0, Math.min(100, p))}%`, ...(c ? { background: c } : {}) }} /></div>;
}

/** Doctor class mark: A solid accent, B soft accent, anything else muted. */
export function ClassMark({ cls, size = "md", fallback = "—" }: { cls: string | null; size?: "sm" | "md"; fallback?: string }) {
  const t = cls === "A" ? "bg-[var(--accent)] text-[var(--accent-ink)]" : cls === "B" ? "bg-[var(--accent-soft)] text-[var(--accent-text)]" : "bg-[var(--surface-3)] text-[var(--ink-soft)]";
  const s = size === "sm" ? "h-7 w-7 rounded-[9px] text-[11px]" : "h-9 w-9 rounded-xl text-xs";
  return <span className={`grid shrink-0 place-items-center font-bold ${s} ${t}`}>{cls || fallback}</span>;
}
