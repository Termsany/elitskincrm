/** Matching Daftra customers to CRM clinics (fuzzy name tokens + the saved links). Read-only toward Daftra. */
import { query } from "@/lib/db";


const STOP = new Set(["شركة", "مؤسسة", "مجمع", "مجموعة", "عيادات", "عيادة", "مركز", "مستشفى", "طبي", "الطبي", "الطبية", "طبية", "لطب", "وتقويم", "و", "ال", "co", "company", "clinic", "clinics", "center", "centre", "medical", "complex", "group", "hospital", "polyclinic", "est", "ltd", "the", "for", "and", "of",
  // cities — shared by many customers, never identify one
  "riyadh", "الرياض", "رياض", "jeddah", "جده", "جدة", "dammam", "الدمام", "دمام", "khobar", "الخبر", "خبر", "dahran", "dhahran", "الظهران", "ظهران", "qatif", "القطيف", "قطيف", "ahsa", "hasa", "الاحساء", "احساء", "jubail", "الجبيل", "جبيل", "makkah", "مكه", "مكة", "madinah", "المدينه", "المدينة", "taif", "الطائف", "tabuk", "تبوك", "abha", "ابها", "qassim", "القصيم", "buraidah", "بريده", "hofuf", "الهفوف", "ksa", "saudi", "السعوديه", "السعودية"]);
const STOPN = new Set([...STOP].map(w => w.replace(/[أإآ]/g, "ا").replace(/ة/g, "ه").replace(/ى/g, "ي")));
/** Normalised tokens for fuzzy matching Arabic/English business names. */
export function tokens(s: string) {
  return String(s || "").toLowerCase()
    .replace(/[ً-ْـ]/g, "").replace(/[أإآ]/g, "ا").replace(/ة/g, "ه").replace(/ى/g, "ي")
    .replace(/[^\p{L}\p{N}]+/gu, " ").split(" ").map(w => w.replace(/^ال(?=\p{L}{3,})/u, "")).filter(w => w.length > 1 && !STOPN.has(w));
}
export function similarity(a: string, b: string) {
  const A = new Set(tokens(a)), Bt = new Set(tokens(b)); if (!A.size || !Bt.size) return 0;
  const same = (w: string, x: string) => w === x || (x.length > 3 && w.length > 3 && (x.startsWith(w) || w.startsWith(x)));
  let hit = 0; for (const w of A) if ([...Bt].some(x => same(w, x))) hit++;
  return hit / Math.min(A.size, Bt.size) * (Math.min(A.size, Bt.size) / Math.max(A.size, Bt.size)) ** 0.25;
}

/** Customers with open balances + their link + an automatic suggestion (best clinic by name, rep with most visits there in 180 days). */
export async function clientLinks(today: string) {
  const [cl, links, clinics, reps, fu] = await Promise.all([
    query<{ client_id: string; name: string; unpaid: number; overdue: number; n: number; oldest: number | null }>(`SELECT client_id, max(client_name) name, sum(unpaid)::float8 unpaid,
      sum(unpaid) FILTER (WHERE invoice_date + COALESCE(due_days,0) < $1::date)::float8 overdue, count(*)::int n,
      max($1::date - (invoice_date + COALESCE(due_days,0))) FILTER (WHERE unpaid > 0) oldest
      FROM daftra_invoices WHERE client_id IS NOT NULL AND payment_status <> 3 GROUP BY client_id ORDER BY sum(unpaid) DESC`, [today]),
    query<{ client_id: string; rep_id: string | null; clinic_id: string | null }>("SELECT client_id, rep_id, clinic_id FROM daftra_client_links"),
    query<{ id: string; name: string; city: string; rep_id: string | null; rep_name: string | null; docs: number }>(`SELECT c.id, c.name, c.city, top.rep_id, top.rep_name, (SELECT count(*) FROM doctors d WHERE d.clinic_id=c.id)::int docs FROM clinics c
      LEFT JOIN LATERAL (SELECT v.sales_rep_id rep_id, u.name rep_name, count(*) n FROM visits v JOIN doctors d ON d.id=v.doctor_id JOIN users u ON u.id=v.sales_rep_id
        WHERE (d.clinic_id=c.id OR lower(btrim(d.clinic_name))=lower(btrim(c.name))) AND v.visited_at > now() - interval '180 days' AND u.role='sales_rep' AND u.active
        GROUP BY 1,2 ORDER BY n DESC LIMIT 1) top ON true WHERE c.active ORDER BY docs DESC, c.name`),
    query<{ id: string; name: string }>("SELECT id, name FROM users WHERE role='sales_rep' AND active ORDER BY name"),
    query<{ client_id: string; result: string; promise_date: string | null; note: string; created_at: string; rep_name: string }>(`SELECT DISTINCT ON (f.client_id) f.client_id, f.result, f.promise_date::text, f.note, f.created_at, u.name rep_name
      FROM collection_followups f JOIN users u ON u.id=f.rep_id ORDER BY f.client_id, f.created_at DESC`),
  ]);
  const L = new Map(links.rows.map(l => [String(l.client_id), l])), F = new Map(fu.rows.map(f => [String(f.client_id), f]));
  return {
    reps: reps.rows, clinics: clinics.rows.map(c => ({ id: c.id, name: c.name, city: c.city, docs: c.docs })),
    clients: cl.rows.map(c => {
      // a clinic with doctors beats a same-named empty one (duplicates created from Daftra names): the doctor page and alerts need doctors
      let best: { clinic_id: string; clinic_name: string; rep_id: string | null; rep_name: string | null; score: number; docs: number } | null = null;
      const rank = (x: { score: number; docs: number }) => (x.docs > 0 ? 1 : 0) + x.score;
      for (const k of clinics.rows) { const sc = similarity(c.name, k.name); if (sc < 0.5) continue; const cand = { clinic_id: k.id, clinic_name: k.name, rep_id: k.rep_id, rep_name: k.rep_name, score: Math.round(sc * 100) / 100, docs: k.docs }; if (!best || rank(cand) > rank(best)) best = cand; }
      const l = L.get(String(c.client_id));
      const linkedDocs = l?.clinic_id ? clinics.rows.find(k => k.id === l.clinic_id)?.docs ?? 0 : null;
      return { client_id: Number(c.client_id), name: c.name, unpaid: Math.round(c.unpaid * 100) / 100, overdue: Math.round((c.overdue || 0) * 100) / 100, invoices: c.n, oldest: c.oldest,
        rep_id: l?.rep_id ?? null, clinic_id: l?.clinic_id ?? null, linked: !!l, suggestion: best, clinic_docs: linkedDocs,
        better: l && linkedDocs === 0 && best && best.docs > 0 && best.clinic_id !== l.clinic_id ? best : null, last_followup: F.get(String(c.client_id)) ?? null };
    }),
  };
}

/** Open invoices of the customers linked to one rep (or all linked customers for the admin). */
