import Link from "next/link";
import { Icon } from "./Icon";

/** Small "open the report" chip used inside pages; every link lands on the same report engine (/admin/reports). */
export default function ReportLink({ href, label = "تقرير", className = "" }: { href: string; label?: string; className?: string }) {
  return <Link href={href} className={`es-report-link inline-flex min-h-9 items-center gap-1.5 rounded-xl bg-[var(--surface)] px-3 text-xs font-medium text-[var(--ink)] transition hover:bg-[var(--surface-3)] ${className}`}>
    <Icon name="reports" size={15} className="text-[var(--accent-text)]" />{label}
  </Link>;
}
