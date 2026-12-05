import Link from "next/link";
import { Icon } from "@/components/Icon";

/** Visit / office time switch at the top of the entry screens (shared with «وقت مكتبي»). */
export default function EntryTabs({ active }: { active: "visit" | "office" }) {
  return <nav aria-label="نوع التسجيل" className="mb-3 grid grid-cols-2 gap-1 rounded-2xl bg-[var(--surface)] p-1">
    {([["visit", "/visits/new", "زيارة", "doctors"], ["office", "/my/office-time", "وقت مكتبي / اجتماع", "work"]] as const).map(([k, href, l, ic]) => k === active
      ? <span key={k} aria-current="page" className="flex min-h-11 items-center justify-center gap-1.5 rounded-xl bg-[var(--accent)] text-sm font-medium text-[var(--accent-ink)]"><Icon name={ic} size={16} />{l}</span>
      : <Link key={k} href={href} className="flex min-h-11 items-center justify-center gap-1.5 rounded-xl text-sm font-medium text-[var(--ink-soft)] transition hover:bg-[var(--surface-2)] hover:text-[var(--ink)]"><Icon name={ic} size={16} />{l}</Link>)}
  </nav>;
}
