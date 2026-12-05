import { Icon } from "./Icon";

export function Card({ children, className = "" }: { children: React.ReactNode; className?: string }) {
  return <div className={`rounded-2xl bg-white border border-[var(--border)] shadow-sm ${className}`}>{children}</div>;
}

export function Badge({
  children,
  tone = "neutral",
}: {
  children: React.ReactNode;
  tone?: "success" | "warn" | "danger" | "neutral" | "info";
}) {
  const map: Record<string, string> = {
    success: "bg-emerald-50 text-emerald-800 border-emerald-200",
    warn: "bg-amber-50 text-amber-800 border-amber-200",
    danger: "bg-red-50 text-red-800 border-red-200",
    neutral: "bg-slate-50 text-slate-700 border-slate-200",
    info: "bg-sky-50 text-sky-800 border-sky-200",
  };
  return <span className={`inline-flex items-center rounded-full border px-2.5 py-0.5 text-xs font-semibold ${map[tone]}`}>{children}</span>;
}

export function Button({
  children,
  variant = "primary",
  className = "",
  ...props
}: React.ButtonHTMLAttributes<HTMLButtonElement> & { variant?: "primary" | "ghost" | "outline" }) {
  const base =
    "inline-flex items-center justify-center rounded-full px-4 py-2.5 text-sm font-bold transition active:scale-[0.98] disabled:opacity-50 disabled:pointer-events-none";
  const v =
    variant === "primary"
      ? "bg-[var(--gold)] text-white hover:bg-[var(--gold-2)] shadow-sm border border-transparent"
      : variant === "outline"
        ? "border border-[var(--border)] bg-white hover:bg-slate-50 text-[var(--ink)]"
        : "hover:bg-slate-100 text-[var(--ink)]";
  return (
    <button className={`${base} ${v} ${className}`} {...props}>
      {children}
    </button>
  );
}

export function Input(props: React.InputHTMLAttributes<HTMLInputElement>) {
  return (
    <input
      {...props}
      className={`w-full rounded-xl border border-[var(--border)] bg-white px-3.5 py-2.5 text-sm outline-none placeholder:text-slate-400 focus:border-[var(--gold)] focus:ring-2 focus:ring-[var(--gold-soft)] transition ${props.className || ""}`}
    />
  );
}

export function Textarea(props: React.TextareaHTMLAttributes<HTMLTextAreaElement>) {
  return (
    <textarea
      {...props}
      className={`w-full rounded-xl border border-[var(--border)] bg-white px-3.5 py-2.5 text-sm outline-none placeholder:text-slate-400 focus:border-[var(--gold)] focus:ring-2 focus:ring-[var(--gold-soft)] transition ${props.className || ""}`}
    />
  );
}

export function Label({ children, required }: { children: React.ReactNode; required?: boolean }) {
  return (
    <label className="text-xs font-semibold text-[var(--muted)] flex items-center gap-1">
      {children}
      {required && <span className="text-red-600 font-bold">*</span>}
    </label>
  );
}

export function Select(props: React.SelectHTMLAttributes<HTMLSelectElement>) {
  return (
    <select
      {...props}
      className={`w-full rounded-xl border border-[var(--border)] bg-white px-3.5 py-2.5 text-sm outline-none focus:border-[var(--gold)] focus:ring-2 focus:ring-[var(--gold-soft)] transition ${props.className || ""}`}
    />
  );
}

export function EmptyState({
  icon = "empty",
  title,
  desc,
  action,
}: {
  icon?: string;
  title: string;
  desc?: string;
  action?: React.ReactNode;
}) {
  return (
    <div className="py-10 flex flex-col items-center text-center px-6">
      <div className="h-16 w-16 rounded-2xl bg-[var(--gold-soft)] border border-[var(--gold)]/20 flex items-center justify-center text-[var(--navy)]">
        <Icon name={icon} size={30} />
      </div>
      <div className="font-extrabold text-[var(--navy)] mt-4">{title}</div>
      {desc && <div className="text-sm text-[var(--muted)] mt-1 max-w-[32ch]">{desc}</div>}
      {action && <div className="mt-4">{action}</div>}
    </div>
  );
}

/* ── Skeletons: loading placeholders, replace plain "جارٍ التحميل..." text ── */
function Skeleton({ className = "" }: { className?: string }) {
  return <div className={`animate-pulse rounded-lg bg-[var(--border)] ${className}`} />;
}

export function SkeletonCard({ className = "" }: { className?: string }) {
  return (
    <div className={`rounded-2xl border border-[var(--border)] bg-white p-4 ${className}`}>
      <Skeleton className="h-4 w-1/3" />
      <div className="mt-3 space-y-2">
        <Skeleton className="h-3 w-full" />
        <Skeleton className="h-3 w-5/6" />
      </div>
    </div>
  );
}
