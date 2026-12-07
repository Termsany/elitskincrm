import { z } from "zod";
import { words } from "@/lib/merge-match";

/** Pure rules of competitor intelligence (lib/competitors reads and writes them): the entry a rep reports, name matching and the numbers. */

export const USAGE = { current: "يستخدمه حاليًا", tried: "جرّبه سابقًا", considering: "يفكر فيه" } as const;
export type Usage = keyof typeof USAGE;
export const USAGE_TONE: Record<Usage, "bad" | "warn" | "mute"> = { current: "bad", tried: "mute", considering: "warn" };

/** The matching key of a typed product name: spelling-normalised words (alef, ta marbuta, ya, Arabic and Latin diacritics, case, punctuation). */
export const competitorKey = (name: string) => words(name.normalize("NFD").replace(/[\u0300-\u036f]/g, "").normalize("NFC")).join(" ").slice(0, 80);

/** One competitor entry of a visit: a catalog product, or a name the catalog does not know yet. Nothing else is required. */
export const competitorEntrySchema = z.object({
  productId: z.string().uuid().optional(),
  name: z.string().trim().max(80).optional(),
  usage: z.enum(["current", "tried", "considering"]),
  price: z.number().min(0).max(100000).nullable().optional(),
  offer: z.string().trim().max(200).optional(),
  note: z.string().trim().max(500).optional(),
}).refine(e => !!e.productId || competitorKey(e.name || "").length >= 2, "اختر المنتج المنافس أو اكتب اسمه");
export type CompetitorEntry = z.infer<typeof competitorEntrySchema>;

/* ───── numbers ───── */

export function median(xs: number[]): number | null {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b), m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}
/** Reported prices: the latest one (by report time), the lowest and the median. */
export function priceStats(reports: Array<{ price: number | null; at: string }>) {
  const xs = reports.filter((r): r is { price: number; at: string } => r.price !== null && Number.isFinite(r.price));
  if (!xs.length) return { latest: null, min: null, median: null, n: 0 };
  const latest = xs.reduce((a, r) => r.at > a.at ? r : a).price;
  return { latest, min: Math.min(...xs.map(r => r.price)), median: median(xs.map(r => r.price)), n: xs.length };
}
/** Change against the previous period in whole percent; null without a base. */
export const trendPct = (now: number, prev: number) => prev ? Math.round((now - prev) / prev * 100) : null;

export type Mention = { key: string; clinic: string; usage: Usage; price: number | null; at: string; current: boolean };
export type Ranked = { key: string; mentions: number; clinics: number; prevMentions: number; prevClinics: number; trend: number | null; prices: ReturnType<typeof priceStats> };
/**
 * Competitor products ranked by mentions, then by distinct clinics using them («يستخدمه حاليًا»), each with the same figures
 * for the previous period. `current` marks a mention of this period (the rest are the previous period's).
 */
export function rankCompetitors(mentions: Mention[]): Ranked[] {
  const by = new Map<string, Mention[]>();
  for (const m of mentions) by.set(m.key, [...(by.get(m.key) || []), m]);
  return [...by.entries()].map(([key, ms]) => {
    const now = ms.filter(m => m.current), prev = ms.filter(m => !m.current);
    const clinics = (xs: Mention[]) => new Set(xs.filter(m => m.usage === "current").map(m => m.clinic)).size;
    return { key, mentions: now.length, clinics: clinics(now), prevMentions: prev.length, prevClinics: clinics(prev), trend: trendPct(now.length, prev.length), prices: priceStats(now) };
  }).filter(r => r.mentions > 0)
    .sort((a, b) => b.mentions - a.mentions || b.clinics - a.clinics || a.key.localeCompare(b.key));
}

/** Count by a label, most first (top cities). */
export function topCounts(xs: string[], n = 5) {
  const m = new Map<string, number>();
  for (const x of xs) if (x.trim()) m.set(x.trim(), (m.get(x.trim()) || 0) + 1);
  return [...m.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], "ar")).slice(0, n).map(([name, count]) => ({ name, count }));
}

/** The visit form's competitor rows (as typed) → the entries sent with the visit. Empty rows are dropped; a named row needs the doctor's use. */
export type CompetitorRow = { productId: string; name: string; usage: Usage | ""; price: string; offer: string; note: string };
export const emptyCompetitorRow = (): CompetitorRow => ({ productId: "", name: "", usage: "", price: "", offer: "", note: "" });
export function collectCompetitors(rows: CompetitorRow[]): { items: CompetitorEntry[]; error: string | null } {
  const named = rows.filter(r => r.productId || r.name.trim());
  if (named.some(r => !r.usage)) return { items: [], error: "حدد استخدام الطبيب لكل منتج منافس" };
  const price = (s: string) => s.trim() === "" ? null : Number(s.replace(/[٠-٩]/g, d => String("٠١٢٣٤٥٦٧٨٩".indexOf(d))).replace(",", "."));
  if (named.some(r => { const p = price(r.price); return p !== null && !(Number.isFinite(p) && p >= 0 && p <= 100000); })) return { items: [], error: "سعر المنتج المنافس غير صحيح" };
  return {
    error: null,
    items: named.map(r => ({
      ...(r.productId ? { productId: r.productId } : { name: r.name.trim().slice(0, 80) }), usage: r.usage as Usage,
      ...(price(r.price) !== null ? { price: price(r.price) } : {}), ...(r.offer.trim() ? { offer: r.offer.trim().slice(0, 200) } : {}), ...(r.note.trim() ? { note: r.note.trim().slice(0, 500) } : {}),
    })),
  };
}
