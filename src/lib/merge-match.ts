/** Pure: find likely duplicate clinics and doctors (names typed differently for the same place / person). */

const AR: Array<[RegExp, string]> = [[/[أإآ]/g, "ا"], [/ة/g, "ه"], [/ى/g, "ي"], [/[ًٌٍَُِّْـ]/g, ""]];
const CLINIC_STOP = new Set(["clinic", "clinics", "center", "centre", "medical", "complex", "polyclinic", "co", "company", "عياده", "عيادات", "مركز", "مجمع", "طبي", "الطبي", "شركه"]);
const DR = /^(dr|doctor|د)\.?\s+|^د\./i;

function arNorm(s: string) { let x = (s || "").toLowerCase().trim(); for (const [re, r] of AR) x = x.replace(re, r); return x; }
/** Spelling-normalised words (alef forms, ta marbuta, ya, diacritics, case, punctuation). */
export const words = (s: string) => arNorm(s).replace(/[^\p{L}\p{N}]+/gu, " ").split(" ").filter(Boolean);

/** Compact clinic key: no punctuation/spaces, generic words dropped, and the clinic's own city dropped ("HOSN - Dammam" in Dammam → "hosn"). */
export function clinicKey(name: string, city = "") {
  const cityWords = new Set(words(city).flatMap(w => [w, w.replace(/^al/, "")]).concat(words(city).join("")));
  const w = words(name).filter(x => !CLINIC_STOP.has(x) && !cityWords.has(x) && !cityWords.has(x.replace(/^al/, "")) && x !== "al" && x !== "ال");
  return (w.join("") || words(name).join("")).replace(/^al(?=[a-z]{3,})/, "");
}
function doctorKey(name: string) { return words(arNorm(name).replace(DR, "")).join("").replace(/^(dr|د)(?=[\p{L}]{4,})/u, ""); }

/** Letters people swap when they type one name (ق/ك, q/k, a final y/i), folded only to judge "one letter apart". */
const sound = (k: string) => k.replace(/ق/g, "ك").replace(/q/g, "k").replace(/y$/, "i");
/**
 * How a Latin name sounds: Abo/Abu and Al fused, doubled letters single, ee/ea/y → i, ou/oo/o → u, q → k, kh/gh/ph → k/g/f,
 * final e dropped. "Shermin Abo Zaid" and "shermeen abuzaid", "Mohamed Bassem" and "Basem" end up the same.
 */
export function latinSound(name: string) { return latinWords(name).join(""); }
function latinWords(name: string) {
  const w = words(arNorm(name).replace(DR, "")).filter(x => /^[a-z]+$/.test(x));
  const fused: string[] = [];
  for (const x of w) { const prev = fused.at(-1); if (prev && /^(al|el|abu|abo|abou|bin|ben)$/.test(prev)) fused[fused.length - 1] = prev + x; else fused.push(x); }
  return fused.map(x => x.replace(/^(abo|abou)/, "abu").replace(/^el/, "al").replace(/e$/, "")
    .replace(/q/g, "k").replace(/kh/g, "k").replace(/gh/g, "g").replace(/ph/g, "f")
    .replace(/(ee|ea|ie|ei|y)/g, "i").replace(/(ou|oo|o)/g, "u").replace(/e(?=[aiu])/g, "")
    .replace(/(.)\1+/g, "$1"));
}
/**
 * Two Latin spellings of one name: the first names sound alike (one letter apart at most: Ebtesar / Ibtesar) and
 * the rest sounds the same or its consonants are one letter apart on a long name (Badarane / Baddani).
 * Mohamed / Mahmoud are two names: their first names differ by more than one letter.
 */
function spokenSame(a: string, b: string) {
  const x = latinWords(a), y = latinWords(b);
  if (x.length < 2 || y.length < 2) return false;
  if (x[0] !== y[0] && (Math.min(x[0].length, y[0].length) < 4 || lev(x[0], y[0], 1) > 1)) return false;
  const rx = x.slice(1).join(""), ry = y.slice(1).join("");
  if (rx.length < 4 || ry.length < 4) return false;
  return rx === ry || (skeleton(rx).length >= 4 && lev(skeleton(rx), skeleton(ry), 1) <= 1 && lev(rx, ry, 3) <= (Math.min(rx.length, ry.length) >= 7 ? 3 : 2));
}
/** The consonants only (vowels differ most between spellings): "ebtesarfaruk" / "ibtesarfaruk" → "btsrfrk". */
const skeleton = (k: string) => k.replace(/^[aeiou]+/, "").replace(/[aeiouh]/g, "");

function lev(a: string, b: string, max = 3) {
  if (Math.abs(a.length - b.length) > max) return max + 1;
  let prev = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    for (let j = 1; j <= b.length; j++) cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    prev = cur;
  }
  return prev[b.length];
}
/** Two cities are the same place (either blank counts as the same). */
export const sameCity = (a: string, b: string) => !a.trim() || !b.trim() || clinicKey(a) === clinicKey(b) || cityName(a) === cityName(b) || (Math.min(cityName(a).length, cityName(b).length) >= 5 && lev(cityName(a), cityName(b), 1) <= 1);
/** "Al Khobar", "Alkhobr" and "khobar" are one city, one letter apart at most. */
const cityName = (c: string) => arNorm(c).replace(/^al\s*/, "");

/* ───── one doctor typed twice by hand: looser than spokenSame, so it only ever suggests ───── */

const noAl = (w: string) => w.length > 4 ? w.replace(/^al/, "") : w;
const firstAlike = (x: string, y: string) => x === y || (lev(x, y, 2) <= 2 && skeleton(x).length >= 2 && skeleton(x) === skeleton(y)) || (Math.min(x.length, y.length) >= 4 && lev(x, y, 1) <= 1);
const familyAlike = (x: string, y: string) => Math.min(x.length, y.length) >= 4 && (lev(x, y, 1) <= 1 || (skeleton(x).length >= 2 && skeleton(x) === skeleton(y) && lev(x, y, 2) <= 2));
/**
 * "both": the first names sound alike and one of the other names too ("Kaml Zardi" / "Kamal El Zardy");
 * "first": only the first names do; "alone": so do they, and one of the two records has no other name ("Nesreen").
 */
function alike(a: string, b: string): "both" | "first" | "alone" | null {
  // "Abd Al Kafi", "Abdelkafi" and "Abdulkafi" are one name
  const parts = (n: string) => latinWords(n.replace(/\babd\s+(al|el|ul)?\s*/gi, "abdel")).map(w => noAl(w).replace(/^abd(al|el|il|ul)/, "abd"));
  const [fx, ...rx] = parts(a), [fy, ...ry] = parts(b);
  if (!fx || !fy || !firstAlike(fx, fy)) return null;
  if (!rx.length || !ry.length) return Math.min(fx.length, fy.length) >= 5 ? "alone" : "first";
  const all = (r: string[]) => r.length > 1 ? [...r, r.join("")] : r;
  return all(rx).some(x => all(ry).some(y => familyAlike(x, y))) ? "both" : "first";
}
const GENERIC = new Set(["saudi", "dr", "hospital", "branch", "care", "hair", "transplant", "smile", "smiles", "derma", "dental", "group", "health"]);
/** The clinics carry one name, whatever the branch: "Testara" / "TESTARA - North". */
function sameBrand(a: string, b: string) {
  const names = (c: string) => latinWords(c).map(noAl).filter(w => w.length >= 3 && !CLINIC_STOP.has(w) && !GENERIC.has(w) && !/^(kubar|kobar|damam|dahran|rakah|jubail|jubil|qatif|ahsa)$/.test(w));
  return names(a).some(x => names(b).some(y => x === y || (Math.min(x.length, y.length) >= 4 && skeleton(x).length >= 2 && skeleton(x) === skeleton(y) && lev(x, y, 2) <= 2)));
}
/** The same number, also when a digit was added or dropped: eight digits in a row are shared. */
function samePhone(a: string, b: string) {
  if (a.length < 8 || b.length < 8) return false;
  if (a.slice(-9) === b.slice(-9)) return true;
  for (let i = 0; i + 8 <= a.length; i++) if (b.includes(a.slice(i, i + 8))) return true;
  return false;
}

/** How far apart two clinic keys are: 0 the same name, 1–2 a typo on a longer name, null a different clinic. */
export function keyDistance(kx: string, ky: string): number | null {
  if (!kx || !ky) return null;
  const d = kx === ky ? 0 : Math.min(kx.length, ky.length) >= 7 ? lev(kx, ky, 2) : 9;
  return d <= 2 ? d : null;
}

export type MClinic = { id: string; name: string; city: string; clients: number[]; doctors: number; visits: number };
/** `clients`: the Daftra customers of the doctor's clinic (empty when it is not linked). */
export type MDoctor = { id: string; name: string; clinic_id: string | null; clinic_name: string; city?: string; phone: string; visits: number; clients?: number[] };
/** `score`: confidence 0–100, the list is sorted by it; `strength` is "strong" from STRONG_SCORE. */
export type Pair = { a: string; b: string; strength: "strong" | "possible"; score: number; why: string };

/** A pair is suggested from MIN_SCORE, and shown as a likely duplicate («مكرر غالبًا») from STRONG_SCORE. */
export const MIN_SCORE = 40, STRONG_SCORE = 70;
const pair = (a: string, b: string, score: number, why: string[]): Pair =>
  ({ a, b, score: Math.min(100, score), strength: score >= STRONG_SCORE ? "strong" : "possible", why: why.join(" · ") });
const shared = (x: number[] = [], y: number[] = []) => x.some(k => y.includes(k));
const apart = (x: number[] = [], y: number[] = []) => x.length > 0 && y.length > 0 && !shared(x, y);
const byScore = (p: Pair, q: Pair) => q.score - p.score;

/** A pair the owner marked «ليسا مكررين» (merge_dismissals); either order. */
export type Dismissal = { kind: string; a: string; b: string };
const pairKey = (kind: string, a: string, b: string) => `${kind}:${[a, b].sort().join(":")}`;
/** Drops the pairs the owner already said are two different records, so they are never suggested again. */
export function withoutDismissed(pairs: Pair[], kind: "clinic" | "doctor", dismissed: Dismissal[]) {
  const off = new Set(dismissed.map(x => pairKey(x.kind, x.a, x.b)));
  return pairs.filter(p => !off.has(pairKey(kind, p.a, p.b)));
}

/** Same city and the same name once spelling noise is removed (or ≤2 typos on longer names). Never pairs clinics tied to different Daftra customers. */
export function clinicPairs(cs: MClinic[]): Pair[] {
  const out: Pair[] = [];
  const keys = cs.map(c => ({ c, k: clinicKey(c.name, c.city) }));
  for (let i = 0; i < keys.length; i++) for (let j = i + 1; j < keys.length; j++) {
    const { c: x, k: kx } = keys[i], { c: y, k: ky } = keys[j];
    if (!sameCity(x.city, y.city) || apart(x.clients, y.clients)) continue;
    const d = keyDistance(kx, ky);
    if (d === null) continue;
    const daftra = shared(x.clients, y.clients);
    out.push(pair(x.id, y.id, (d === 0 ? 80 : 55) + (daftra ? 20 : 0), [d === 0 ? "نفس الاسم بكتابة مختلفة" : "الاسم متشابه جدًا (خطأ إملائي)", ...(daftra ? ["نفس عميل دفترة"] : [])]));
  }
  return out.sort(byScore);
}

/**
 * Same person: the same name once spelling and «د.» are removed (or one typo on a long name), scored by what backs it up:
 * the same phone (+40), the same clinic (+35) or the same clinic spelled differently (+30), the same Daftra customer (+25)
 * and the same city (+10). Without the same phone, two cities or two different Daftra customers are two doctors, and a
 * one-letter difference needs a clinic to back it up.
 * Names typed by hand in two ways (alike) are suggested too, when the phone, the clinic, its name or the city agree.
 */
export function doctorPairs(ds: MDoctor[]): Pair[] {
  const out: Pair[] = [];
  const keys = ds.map(d => ({ d, k: doctorKey(d.name), p: (d.phone || "").replace(/\D/g, ""), ck: clinicKey(d.clinic_name, d.city) }));
  for (let i = 0; i < keys.length; i++) for (let j = i + 1; j < keys.length; j++) {
    const { d: x, k: kx, p: px, ck: cx } = keys[i], { d: y, k: ky, p: py, ck: cy } = keys[j];
    if (kx.length < 4 || ky.length < 4) continue;
    const found = exactPair(x, y, kx, ky, px, py, cx, cy) ?? alikePair(x, y, px, py);
    if (found) out.push(found);
  }
  return out.sort(byScore);
}
function alikePair(x: MDoctor, y: MDoctor, px: string, py: string): Pair | null {
  const how = alike(x.name, y.name);
  if (!how) return null;
  const phone = samePhone(px, py), city = sameCity(x.city || "", y.city || ""), known = !!x.city?.trim() && !!y.city?.trim();
  const clinic = !!x.clinic_id && x.clinic_id === y.clinic_id, brand = !clinic && sameBrand(x.clinic_name, y.clinic_name);
  if (!phone && (how === "first" || !(clinic || brand || (how === "both" && known && city)))) return null;
  // a name alone is not enough for two clinics that are two different Daftra customers
  if (!phone && !clinic && !brand && apart(x.clients, y.clients)) return null;
  const score = (how === "both" ? 30 : 25) + (phone ? 40 : 0) + (clinic ? 30 : brand ? 20 : 0) + (city ? 10 : 0);
  if (score < MIN_SCORE) return null;
  return pair(x.id, y.id, score, [how === "both" ? "الاسم متشابه" : how === "alone" ? "نفس الاسم الأول، وأحدهما بلا اسم عائلة" : "نفس الاسم الأول", ...(phone ? ["نفس رقم الهاتف"] : []),
    ...(clinic ? ["نفس العيادة"] : brand ? ["عيادة باسم متشابه"] : []), ...(!phone && !clinic && !brand ? ["في عيادتين مختلفتين"] : [])]);
}
function exactPair(x: MDoctor, y: MDoctor, kx: string, ky: string, px: string, py: string, cx: string, cy: string): Pair | null {
  const same = kx === ky;
  // Latin spellings of one name: the same sound, or consonants one letter apart on a long name ("Badarane" / "Baddani")
  const spoken = !same && spokenSame(x.name, y.name);
  const near = !same && (spoken || (Math.min(kx.length, ky.length) >= 8 && lev(sound(kx), sound(ky), 1) <= 1));
  if (!same && !near) return null;
  const phone = samePhone(px, py), city = sameCity(x.city || "", y.city || "");
  const clinic = !!x.clinic_id && x.clinic_id === y.clinic_id, spelled = !clinic && keyDistance(cx, cy) === 0;
  const daftra = !clinic && shared(x.clients, y.clients);
  if (!phone && (!city || apart(x.clients, y.clients))) return null;
  if (near && !phone && !clinic && !spelled) return null;
  const why = [same ? "نفس الاسم" : "الاسم متشابه جدًا", ...(phone ? ["نفس رقم الهاتف"] : []), ...(clinic ? ["نفس العيادة"] : spelled ? ["نفس العيادة بكتابة مختلفة"] : []),
    ...(daftra ? ["نفس عميل دفترة"] : []), ...(!phone && !clinic && !spelled && !daftra ? ["في عيادتين — قد يعمل في كلتيهما"] : [])];
  const score = (same ? 40 : 25) + (phone ? 40 : 0) + (clinic ? 35 : spelled ? 30 : 0) + (daftra ? 25 : 0) + (city ? 10 : 0);
  return score >= MIN_SCORE ? pair(x.id, y.id, score, why) : null;
}
