import { tokens } from "@/lib/collections";

/**
 * Pure: whose sale is a distributor's invoice? The owner writes the clinic in the invoice's printed note; this reads the note
 * and finds the one customer or clinic it names.
 */

/** The printed note as plain text: line breaks kept, the bank details table and the tags dropped. */
export function noteText(html: unknown) {
  return String(html ?? "")
    .replace(/<table[^>]*class="[^"]*bank-table[^"]*"[\s\S]*?<\/table>/gi, " ")
    .replace(/<(br|\/p|\/div|\/tr|\/li|\/h\d)\b[^>]*>/gi, "\n").replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/gi, " ").replace(/&amp;/gi, "&").replace(/&quot;/gi, '"').replace(/&#0?39;/g, "'").replace(/&lt;/gi, "<").replace(/&gt;/gi, ">")
    .split("\n").map(l => l.replace(/[ \t\r]+/g, " ").trim()).filter(Boolean).join("\n").slice(0, 1000);
}

/** A line that says who the customer is («العميل: …», «العيادة - …», "Client: …") is the answer on its own; otherwise the whole note is searched. */
const LABEL = /^\s*(?:ال)?(?:عميل|عياد[ةه]|مجمع|مركز|client|clinic|customer)\s*[:：\-–]\s*(.+)$/i;
const named = (note: string) => { for (const l of note.split("\n")) { const m = l.match(LABEL); if (m) return m[1].trim(); } return null; };

/** Every word, the generic ones and the cities too: what tells «الحسن الدمام» from «الحسن الظهران». */
const rawWords = (t: string) => new Set(String(t || "").toLowerCase().replace(/[ً-ْـ]/g, "").replace(/[أإآ]/g, "ا").replace(/ة/g, "ه").replace(/ى/g, "ي").split(/[^\p{L}\p{N}]+/u).filter(Boolean));
/** Among parties that tie, the one whose name shares the most of the note's words, when there is exactly one. */
function byAllWords(text: string, tied: Party[]): Party | null {
  const T = rawWords(text), score = (p: Party) => Math.max(...p.names.map(n => [...rawWords(n)].filter(w => T.has(w)).length));
  const s = tied.map(p => ({ p, n: score(p) })), top = Math.max(...s.map(x => x.n)), best = s.filter(x => x.n === top);
  return best.length === 1 ? best[0].p : null;
}

export type Party = { key: string; kind: "client" | "clinic"; id: string; names: string[] };
export type EndMatch = { state: "matched"; party: Party } | { state: "ambiguous"; parties: Party[] } | { state: "none" };

/**
 * A party is named when every word of one of its names (collections.tokens: generic words such as «عيادات» and city names
 * left out) stands in the text. A longer name wins over a name inside it («شام الجديدة» over «شام»); two different names in
 * one note, or a tie, are left to a person.
 */
export function matchEnd(note: string, parties: Party[]): EndMatch {
  const text = named(note) ?? note, T = new Set(tokens(text));
  if (!T.size) return { state: "none" };
  const hits: Array<{ party: Party; words: string[] }> = [];
  for (const p of parties) {
    let best: string[] = [];
    for (const n of p.names) { const w = [...new Set(tokens(n))]; if (w.length > best.length && w.every(x => T.has(x))) best = w; }
    if (best.length) hits.push({ party: p, words: best });
  }
  if (!hits.length) {
    // a short note may give only part of a long name («الحسن» for «شركة الحسن والجمال»): every word of the note stands in the name
    if (T.size > 4) return { state: "none" };
    const part = parties.filter(p => p.names.some(n => { const w = new Set(tokens(n)); return [...T].every(x => w.has(x) || [...w].some(y => y.length > 3 && (y === `و${x}` || y.endsWith(x) && y.length - x.length <= 2))); }));
    return part.length === 1 ? { state: "matched", party: part[0] } : part.length ? { state: "ambiguous", parties: part.slice(0, 8) } : { state: "none" };
  }
  // the longest name wins only over names inside it («شام» inside «شام الجديدة»); two different names in one note are a person's call
  const top = hits.reduce((a, b) => b.words.length > a.words.length ? b : a);
  const rivals = hits.filter(h => h !== top && (h.words.length === top.words.length || !h.words.every(w => top.words.includes(w))));
  if (!rivals.length) return { state: "matched", party: top.party };
  const tied = [top, ...rivals].map(h => h.party), same = rivals.every(h => h.words.length === top.words.length && h.words.every(w => top.words.includes(w)));
  const one = same ? byAllWords(text, tied) : null;
  return one ? { state: "matched", party: one } : { state: "ambiguous", parties: tied.slice(0, 8) };
}
