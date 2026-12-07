import { z } from "zod";
import { clinicKey, keyDistance, sameCity } from "@/lib/merge-match";

/**
 * Pure rules of the competitor profiles (lib/competitor-profiles reads and writes them): the shapes the owner edits,
 * matching the clinics known from public sources to the app's clinics, and the research proposals (diff and apply).
 */

export const EVIDENCE = { strong: "قوية", limited: "محدودة", weak: "ضعيفة", none: "غير متاحة" } as const;
export type EvidenceLevel = keyof typeof EVIDENCE;
export const EVIDENCE_TONE: Record<EvidenceLevel, "ok" | "warn" | "bad" | "mute"> = { strong: "ok", limited: "warn", weak: "bad", none: "mute" };
export const VERIFIED = "موثّق بمصدر", UNVERIFIED = "غير مؤكد";

const url = z.string().trim().max(600).regex(/^https?:\/\/[^\s]+$/, "رابط المصدر يجب أن يبدأ بـ https://");
const text = (max: number) => z.string().trim().max(max);
export const claimSchema = z.object({ text: text(600).min(2, "اكتب النص"), verified: z.boolean(), urls: z.array(url).max(6) })
  .refine(c => !c.verified || c.urls.length > 0, "العبارة الموثّقة تحتاج إلى رابط مصدر");
export const avoidSchema = z.object({ text: text(300).min(2, "اكتب العبارة"), why: text(300) });
export const sourceSchema = z.object({ title: text(160).min(2, "اكتب عنوان المصدر"), url });
export const knownUserSchema = z.object({
  name_ar: text(120).min(2, "اكتب اسم العيادة"), name_en: text(120), city_ar: text(60), city_en: text(60), note: text(200), url,
});
export const talkingPointSchema = claimSchema.and(z.object({ productId: z.string().uuid() }));
export type Claim = z.infer<typeof claimSchema>;
export type Avoid = z.infer<typeof avoidSchema>;
export type Source = z.infer<typeof sourceSchema>;
export type KnownUser = z.infer<typeof knownUserSchema>;

const level = z.enum(["strong", "limited", "weak", "none"]);
const price = z.number().min(0).max(1_000_000).nullable();
export const profileInputSchema = z.object({
  what_it_is: text(2000), mechanism: text(2000), evidence_level: level, evidence: text(3000), sessions: text(500),
  price_text: text(1500), price_min: price, price_max: price, presence: text(2000), regulatory: text(2000),
  strengths: z.array(claimSchema).max(20), weaknesses: z.array(claimSchema).max(20), avoid: z.array(avoidSchema).max(20),
  sources: z.array(sourceSchema).max(60), talking_points: z.array(talkingPointSchema).max(60), known_users: z.array(knownUserSchema).max(80),
}).refine(p => p.price_min === null || p.price_max === null || p.price_min <= p.price_max, "الحد الأدنى للسعر أكبر من الحد الأعلى");
export type ProfileInput = z.infer<typeof profileInputSchema>;

export const ourProfileInputSchema = z.object({
  what_it_is: text(2000), evidence_level: level, evidence: text(3000), allowed: z.array(claimSchema).max(30), avoid: z.array(avoidSchema).max(30),
  gaps: z.array(text(400).min(2)).max(30), sources: z.array(sourceSchema).max(60),
});
export type OurProfileInput = z.infer<typeof ourProfileInputSchema>;

/* ───── known users → the app's clinics ───── */

export type ClinicRef = { id: string; name: string; city: string };
/**
 * The app clinic a publicly known user is, by name and city (lib/merge-match rules, Arabic or English spelling); null when
 * none matches or two different clinics match equally well. Never creates a clinic.
 */
export function matchClinic(u: Pick<KnownUser, "name_ar" | "name_en" | "city_ar" | "city_en">, clinics: ClinicRef[]): ClinicRef | null {
  const names = [u.name_ar, u.name_en].filter(n => n.trim()), cities = [u.city_ar, u.city_en].filter(c => c.trim());
  let best: { c: ClinicRef; d: number } | null = null, tie = false;
  for (const c of clinics) {
    const k = clinicKey(c.name, c.city);
    let d: number | null = null;
    for (const n of names) for (const city of cities.length ? cities : [""]) {
      if (city && !sameCity(city, c.city)) continue;
      const x = keyDistance(clinicKey(n, city || c.city), k);
      if (x !== null && (d === null || x < d)) d = x;
    }
    if (d === null) continue;
    if (!best || d < best.d) { best = { c, d }; tie = false; } else if (d === best.d && best.c.id !== c.id) tie = true;
  }
  return best && !tie ? best.c : null;
}

/* ───── research proposals ───── */

export const FIELDS = { price: "نطاق السعر", presence: "الوجود في السعودية والوكيل", evidence: "قوة الأدلة", regulatory: "الوضع التنظيمي", clinics: "عيادات جديدة تقدّمه" } as const;
export type Field = keyof typeof FIELDS;
export type Proposed =
  | { field: "price"; text: string; min: number | null; max: number | null }
  | { field: "presence" | "regulatory"; text: string }
  | { field: "evidence"; text: string; level: EvidenceLevel }
  | { field: "clinics"; clinics: KnownUser[] };
export type ProfileState = { price_text: string; price_min: number | null; price_max: number | null; presence: string; regulatory: string; evidence: string; evidence_level: EvidenceLevel; sources: Source[] };

const norm = (s: string) => s.replace(/\s+/g, " ").trim();
const userKey = (u: Pick<KnownUser, "name_ar" | "city_ar">) => `${clinicKey(u.name_ar, u.city_ar)}|${clinicKey(u.city_ar)}`;

/** The profile's current value of a field, in the shape of a proposal (for the before side of the diff). */
export function currentValue(p: ProfileState, field: Field, users: KnownUser[]): Proposed {
  switch (field) {
    case "price": return { field, text: p.price_text, min: p.price_min, max: p.price_max };
    case "evidence": return { field, text: p.evidence, level: p.evidence_level };
    case "clinics": return { field, clinics: users };
    default: return { field, text: p[field] };
  }
}

/** The proposal with what the profile already says removed; null when nothing would change (clinics already known included). */
export function effectiveChange(p: ProfileState, users: KnownUser[], x: Proposed): Proposed | null {
  if (x.field === "clinics") {
    const known = new Set(users.map(userKey)), seen = new Set<string>();
    const fresh = x.clinics.filter(c => { const k = userKey(c); if (known.has(k) || seen.has(k)) return false; seen.add(k); return true; });
    return fresh.length ? { field: "clinics", clinics: fresh } : null;
  }
  const cur = currentValue(p, x.field, users) as Exclude<Proposed, { field: "clinics" }>;
  const same = norm(cur.text) === norm(x.text)
    && (x.field !== "price" || (cur.field === "price" && cur.min === x.min && cur.max === x.max))
    && (x.field !== "evidence" || (cur.field === "evidence" && cur.level === x.level));
  return same || !norm(x.text) ? null : x;
}

/** Accepting a proposal: the profile columns it sets (updated_by research) and the known users it adds; its sources join the profile's. */
export function applyProposal(p: ProfileState, users: KnownUser[], x: Proposed, sources: Source[]) {
  const change = effectiveChange(p, users, x);
  const have = new Set(p.sources.map(s => s.url));
  const nextSources = [...p.sources, ...sources.filter(s => !have.has(s.url) && (have.add(s.url), true))];
  const patch: Partial<ProfileState> = { sources: nextSources };
  let addUsers: KnownUser[] = [];
  if (change?.field === "price") Object.assign(patch, { price_text: norm(change.text), price_min: change.min, price_max: change.max });
  else if (change?.field === "evidence") Object.assign(patch, { evidence: norm(change.text), evidence_level: change.level });
  else if (change?.field === "presence" || change?.field === "regulatory") patch[change.field] = norm(change.text);
  else if (change?.field === "clinics") addUsers = change.clinics;
  return { changed: !!change, patch, addUsers };
}

export type DiffPart = { t: "same" | "add" | "del"; s: string };
/** Word-level diff of two texts (longest common subsequence), adjacent parts of the same kind merged. */
export function wordDiff(a: string, b: string): DiffPart[] {
  const x = norm(a) ? norm(a).split(" ") : [], y = norm(b) ? norm(b).split(" ") : [];
  if (x.length * y.length > 250_000) return [...(x.length ? [{ t: "del" as const, s: x.join(" ") }] : []), ...(y.length ? [{ t: "add" as const, s: y.join(" ") }] : [])];
  const L = Array.from({ length: x.length + 1 }, () => new Array<number>(y.length + 1).fill(0));
  for (let i = x.length - 1; i >= 0; i--) for (let j = y.length - 1; j >= 0; j--) L[i][j] = x[i] === y[j] ? L[i + 1][j + 1] + 1 : Math.max(L[i + 1][j], L[i][j + 1]);
  const out: DiffPart[] = [];
  const push = (t: DiffPart["t"], s: string) => { const last = out[out.length - 1]; if (last?.t === t) last.s += ` ${s}`; else out.push({ t, s }); };
  let i = 0, j = 0;
  while (i < x.length && j < y.length) {
    if (x[i] === y[j]) { push("same", x[i]); i++; j++; }
    else if (L[i + 1][j] >= L[i][j + 1]) push("del", x[i++]);
    else push("add", y[j++]);
  }
  while (i < x.length) push("del", x[i++]);
  while (j < y.length) push("add", y[j++]);
  return out;
}
