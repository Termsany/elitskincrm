import { pool, query } from "@/lib/db";
import { noteText } from "@/lib/distributor-core";
import { linkEnds } from "@/lib/distributor";
import { linkOrderClients } from "@/lib/orders";

/**
 * Daftra API client — strictly READ-ONLY (GET requests only). Nothing in the CRM ever writes to Daftra.
 * Credentials come from the server environment, never from the browser.
 */
const SUB = () => (process.env.DAFTRA_SUBDOMAIN || "").trim();
const KEY = () => (process.env.DAFTRA_API_KEY || "").trim();
export const daftraConfigured = () => !!SUB() && !!KEY();

type Json = Record<string, unknown>;
async function get(path: string): Promise<Json> {
  for (let attempt = 0; attempt < 3; attempt++) {
    const r = await fetch(`https://${SUB()}.daftra.com/api2/${path}`, { method: "GET", headers: { APIKEY: KEY(), Accept: "application/json" }, cache: "no-store", signal: AbortSignal.timeout(30000) });
    if (r.status === 429 || r.status >= 500) { await new Promise(res => setTimeout(res, 1500 * (attempt + 1))); continue; }
    const j = await r.json().catch(() => null) as Json | null;
    if (!r.ok || !j || j.result !== "successful") throw new Error(`Daftra ${path.split("?")[0]}: HTTP ${r.status} ${String(j?.message || "")}`.trim());
    return j;
  }
  throw new Error(`Daftra ${path.split("?")[0]}: retries exhausted`);
}
/**
 * Reads every page of a list endpoint and returns the inner objects under `key`. Throws instead of returning a short
 * list when the pagination doesn't add up (fewer pages or rows than Daftra reported, or the page cap reached), because
 * the sync deletes local rows that are missing from the listing.
 */
async function listAll(endpoint: string, key: string): Promise<Json[]> {
  const out: Json[] = [];
  let pages = 0, raw = 0, reportedPages: number | null = null, reportedRows: number | null = null, complete = false;
  for (let page = 1; page < 500; page++) {
    const j = await get(`${endpoint}.json?limit=100&page=${page}`);
    const data = Array.isArray(j.data) ? j.data as Json[] : [];
    pages++; raw += data.length;
    for (const x of data) if (x[key]) out.push(x[key] as Json);
    const pg = j.pagination as Json | undefined;
    if (pg && Number(pg.page_count) > 0) reportedPages = Math.max(reportedPages ?? 0, Number(pg.page_count));
    if (pg && pg.total_results != null && Number(pg.total_results) >= 0) reportedRows = Math.max(reportedRows ?? 0, Number(pg.total_results));
    if (!pg || !pg.next) { complete = true; break; }
  }
  const problem = paginationProblem({ complete, pages, raw, reportedPages, reportedRows });
  if (problem) throw new Error(`Daftra ${endpoint}: ${problem}`);
  return out;
}
/** Why a finished listing can't be trusted as complete (null when it looks consistent). Exported for tests. */
export function paginationProblem(p: { complete: boolean; pages: number; raw: number; reportedPages: number | null; reportedRows: number | null }) {
  if (!p.complete) return `pagination did not end after ${p.pages} pages`;
  if (p.reportedPages != null && p.pages < p.reportedPages) return `fetched ${p.pages} of ${p.reportedPages} pages`;
  // rows are compared loosely: invoices created/deleted while paging shift the reported total a little
  if (p.reportedRows != null && p.raw < p.reportedRows * 0.9) return `fetched ${p.raw} of ${p.reportedRows} rows`;
  return null;
}
/**
 * Whether it is safe to delete local rows that are missing from a Daftra listing. An empty listing, or one much smaller
 * than what we already hold, is far more likely a Daftra/API problem than real deletions — so we keep the rows.
 */
export function pruneBlocked(listed: number, current: number): string | null {
  if (current > 0 && listed === 0) return "empty";
  if (current > 50 && listed < current * 0.9) return "shrunk";
  return null;
}
const num = (v: unknown) => { const n = Number(v); return Number.isFinite(n) ? n : 0; };
const r2 = (n: number) => Math.round(n * 100) / 100;
/** Daftra returns ISO dates in lists but the account date format (dd/mm/yyyy) in details. */
export function isoDate(v: unknown) { const s = String(v || "").trim(); const iso = s.match(/^(\d{4})-(\d{2})-(\d{2})/); if (iso) return `${iso[1]}-${iso[2]}-${iso[3]}`; const dmy = s.match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})/); return dmy ? `${dmy[3]}-${dmy[2].padStart(2, "0")}-${dmy[1].padStart(2, "0")}` : ""; }

/** Pure mapping of a sales invoice detail payload to our row + lines. Exported for tests. */
export function mapInvoice(inv: Json) {
  const P = { items: "InvoiceItem", tax: "InvoiceTax", cf: "InvoiceCustomField", party: "client" };
  const items = (Array.isArray(inv[P.items]) ? inv[P.items] : []) as Json[];
  const taxes = Object.values((inv[P.tax] && typeof inv[P.tax] === "object" ? inv[P.tax] : {}) as Record<string, Json>);
  const cf = (Array.isArray(inv[P.cf]) ? inv[P.cf] : []) as Json[];
  const total = num(inv.summary_total);
  const tax = r2(taxes.reduce((s, t) => s + num(t.invoice_value), 0));
  const party = (inv[`${P.party}_business_name`] as string) || [inv[`${P.party}_first_name`], inv[`${P.party}_last_name`]].filter(Boolean).join(" ");
  return {
    row: {
      id: num(inv.id), no: String(inv.no || ""), invoice_date: isoDate(inv.date || inv.issue_date), due_days: num(inv.due_after),
      party_id: inv[`${P.party}_id`] ? num(inv[`${P.party}_id`]) : null, party_name: String(party || "").trim(), city: String(inv[`${P.party}_city`] || "").trim(),
      branch: String(cf.find(f => String(f.label).toLowerCase() === "branch")?.value || "").trim().toLowerCase(),
      payment_status: num(inv.payment_status), currency: String(inv.currency_code || "SAR"),
      net: r2(total - tax), tax, total: r2(total), paid: r2(num(inv.summary_paid)), unpaid: r2(num(inv.summary_unpaid)), refund: r2(num(inv.summary_refund)),
      modified: String(inv.modified || ""), note: noteText(inv.html_notes || inv.notes),
    },
    lines: items.map((it, i) => {
      const lineTax = r2(num(it.summary_tax1) + num(it.summary_tax2));
      return { line: i + 1, product_id: it.product_id ? num(it.product_id) : null, item: String(it.item || "").trim(), quantity: num(it.quantity), unit_price: num(it.unit_price),
        discount: r2(num(it.calculated_discount)), net: r2(num(it.subtotal) - lineTax), tax: lineTax };
    }),
  };
}

let running: Promise<SyncResult> | null = null;
type SyncResult = { invoices: number; updated: number; failed: number; products: number };
/** Incremental sync of what the sales hub needs: sales invoices and the product list (prices for targets). */
export function syncDaftra() {
  if (!running) running = doSync().finally(() => { running = null; });
  return running;
}

const T = { list: "invoices", key: "Invoice", table: "daftra_invoices", items: "daftra_invoice_items", fk: "invoice_id" };
/** One pass over Daftra's invoice list: new, changed and still-open invoices are read in full. Exported for tests. */
export async function syncInvoices() {
  const all = await listAll(T.list, T.key);
  const listed = all.filter(x => String(x.type) === "0" && String(x.draft) !== "1")
    .map(x => ({ id: num(x.id), modified: String(x.modified || ""), date: isoDate(x.date) }));
  const rows = (await query<{ id: string; modified: string; open: boolean }>(`SELECT id, modified, payment_status IN (0, 1) AS open FROM ${T.table}`)).rows;
  const known = new Map(rows.map(r => [Number(r.id), r.modified] as [number, string]));
  // an open invoice (unpaid or partly paid) is read again on every sync: a payment recorded in Daftra may not move
  // `modified`, and collections would keep showing a settled invoice as outstanding. Same pass, no extra list call.
  const open = new Set(rows.filter(r => r.open).map(r => Number(r.id)));
  let updated = 0, failed = 0;
  for (const x of listed.filter(l => known.get(l.id) !== l.modified || open.has(l.id))) {
    // one bad invoice (4xx, timeout, odd payload) must not stop the rest of the sync; its stored copy stays as it was
    try { if (await saveInvoice(x)) updated++; }
    catch (e) { failed++; console.error(`daftra ${T.list}/${x.id}`, e); }
  }
  // invoices whose detail failed are still in `listed`, so their rows are never pruned here
  const blocked = pruneBlocked(listed.length, known.size);
  if (!blocked) await query(`DELETE FROM ${T.table} WHERE NOT (id = ANY($1::bigint[]))`, [listed.map(x => x.id)]);
  else console.error(`daftra ${T.table}: prune skipped (${blocked}) — listed ${listed.length}, stored ${known.size}`);
  // the return documents come in the same list; whatever goes wrong with them never stops the sync
  const returnsFailed = await syncReturns(all.filter(x => RETURN_TYPES.has(String(x.type)) && String(x.draft) !== "1"), !blocked)
    .catch(e => { console.error("daftra returns", e); return 0; });
  return { count: listed.length, updated, failed, returnsFailed, pruneSkipped: blocked ? { listed: listed.length, stored: known.size } : null };
}

/** Daftra document types that return goods: credit note and refund receipt (the same two «المالية» reads). */
const RETURN_TYPES = new Set(["5", "6"]);
/**
 * Stores the return documents with their lines, so daftra_sales_v takes a return off the product that was returned
 * (migration 108). A document is read in full only when new or changed. One whose detail Daftra won't give is logged and
 * skipped (and tried again next time): the view then keeps the refund share of its invoice, as before. Returns the
 * number skipped. `prune` is false when the listing looks cut short, so nothing stored is dropped on a bad answer.
 */
async function syncReturns(docs: Json[], prune: boolean) {
  const known = new Map((await query<{ id: string; modified: string }>("SELECT id, modified FROM daftra_returns")).rows.map(r => [Number(r.id), r.modified] as [number, string]));
  let failed = 0;
  for (const x of docs) {
    const id = num(x.id), modified = String(x.modified || "");
    if (known.get(id) === modified) continue;
    try { await saveReturn(id, modified, isoDate(x.date)); }
    catch (e) { failed++; console.error(`daftra returns ${T.list}/${id}`, e); }
  }
  // a return Daftra no longer lists (deleted, or turned into a draft) stops counting; its lines go with it
  if (prune) await query("DELETE FROM daftra_returns WHERE NOT (id = ANY($1::bigint[]))", [docs.map(x => num(x.id))]);
  return failed;
}
async function saveReturn(id: number, modified: string, listDate: string) {
  const j = await get(`${T.list}/${id}.json`);
  const data = (j.data ?? {}) as Json, doc = data[T.key] as Json | undefined;
  if (!doc) throw new Error(`no "${T.key}" in the detail`);
  // the lines may sit beside the document instead of inside it
  const { row, lines } = mapInvoice({ ...doc, ...Object.fromEntries(Object.entries(data).filter(([k]) => k !== T.key)) });
  const date = listDate || row.invoice_date;
  if (!date) throw new Error("no date");
  const c = await pool.connect();
  try {
    await c.query("BEGIN");
    // Daftra writes a return's figures as negatives or positives; stored positive. orig_id: the invoice it returns, when linked.
    await c.query(`INSERT INTO daftra_returns(id,doc_date,client_id,client_name,orig_id,net,tax,total,modified,synced_at) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,now())
      ON CONFLICT(id) DO UPDATE SET doc_date=$2,client_id=$3,client_name=$4,orig_id=$5,net=$6,tax=$7,total=$8,modified=$9,synced_at=now()`,
      [id, date, row.party_id, row.party_name, num(doc.subscription_id) || null, Math.abs(row.net), Math.abs(row.tax), Math.abs(row.total), modified]);
    await c.query("DELETE FROM daftra_return_items WHERE return_id=$1", [id]);
    for (const l of lines) await c.query("INSERT INTO daftra_return_items(return_id,line,product_id,item,quantity,net,tax) VALUES($1,$2,$3,$4,$5,$6,$7)",
      [id, l.line, l.product_id, l.item, Math.abs(l.quantity), Math.abs(l.net), Math.abs(l.tax)]);
    await c.query("COMMIT");
  } catch (e) { await c.query("ROLLBACK").catch(() => {}); throw e; } finally { c.release(); }
}

async function saveInvoice(x: { id: number; modified: string; date: string }) {
  const j = await get(`${T.list}/${x.id}.json`);
  const { row, lines } = mapInvoice(((j.data as Json)[T.key]) as Json);
  if (x.date) row.invoice_date = x.date; row.modified = x.modified;   // list payload is authoritative (stable formats)
  if (!row.invoice_date) return false;
  const c = await pool.connect();
  try {
    await c.query("BEGIN");
    await c.query(`INSERT INTO daftra_invoices(id,no,invoice_date,due_days,client_id,client_name,client_city,branch,payment_status,currency,net,tax,total,paid,unpaid,refund,modified,note,synced_at)
      VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,now())
      ON CONFLICT(id) DO UPDATE SET no=$2,invoice_date=$3,due_days=$4,client_id=$5,client_name=$6,client_city=$7,branch=$8,payment_status=$9,currency=$10,net=$11,tax=$12,total=$13,paid=$14,unpaid=$15,refund=$16,modified=$17,note=$18,synced_at=now()`,
      [row.id, row.no, row.invoice_date, row.due_days, row.party_id, row.party_name, row.city, row.branch, row.payment_status, row.currency, row.net, row.tax, row.total, row.paid, row.unpaid, row.refund, row.modified, row.note]);
    await c.query(`DELETE FROM ${T.items} WHERE ${T.fk}=$1`, [row.id]);
    for (const l of lines) await c.query(`INSERT INTO ${T.items}(${T.fk},line,product_id,item,quantity,unit_price,discount,net,tax) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9)`, [row.id, l.line, l.product_id, l.item, l.quantity, l.unit_price, l.discount, l.net, l.tax]);
    await c.query("COMMIT");
  } catch (e) { await c.query("ROLLBACK").catch(() => {}); throw e; } finally { c.release(); }
  // a distributor's invoice: whose sale it is, from its note (lib/distributor); a failure here never fails the sync
  await linkEnds(row.id).catch(e => console.error("distributor invoice end", row.id, e));
  return true;
}

/**
 * Freezes who gets credit for each sales line of every closed month (before the current Riyadh month) that isn't frozen
 * yet, so deactivating a rep or changing product assignments later doesn't rewrite past months. Lines that arrive or
 * change product later in a closed month are attributed live until the next run freezes them. Returns lines frozen.
 */
export async function freezeSalesAttribution() {
  const r = await query<{ n: number }>("SELECT daftra_freeze_sales_attrib() AS n");
  return Number(r.rows[0]?.n ?? 0);
}

async function replaceAll(table: string, cols: string[], rows: unknown[][]) {
  const c = await pool.connect();
  try {
    await c.query("BEGIN");
    // Serialize concurrent syncs on the same table and drop repeated ids (Daftra can repeat rows across pages).
    await c.query("SELECT pg_advisory_xact_lock(hashtext($1))", [`daftra:${table}`]);
    await c.query(`DELETE FROM ${table}`);
    const ph = cols.map((_, i) => `$${i + 1}`).join(",");
    const unique = [...new Map(rows.map(r => [String(r[0]), r])).values()];
    for (const r of unique) await c.query(`INSERT INTO ${table}(${cols.join(",")}) VALUES(${ph}) ON CONFLICT DO NOTHING`, r);
    await c.query("COMMIT");
  } catch (e) { await c.query("ROLLBACK").catch(() => {}); throw e; } finally { c.release(); }
}

/** Summary stored in daftra_sync.message, including any invoice that failed and a skipped clean-up. Exported for tests. */
export function syncMessage(sales: { count: number; failed: number; returnsFailed?: number; pruneSkipped: { listed: number; stored: number } | null }) {
  const parts = [`تمت المزامنة — ${sales.count} فاتورة بيع`];
  if (sales.failed) parts.push(`تعذّر جلب ${sales.failed} فاتورة وستُعاد محاولتها في المزامنة القادمة`);
  if (sales.returnsFailed) parts.push(`تعذّر جلب تفاصيل ${sales.returnsFailed} مستند مرتجع؛ يُخصم مرتجعه بالنسبة من فاتورته إلى أن تُجلب تفاصيله`);
  if (sales.pruneSkipped) parts.push(`تنبيه: لم تُحذف الفواتير غير الموجودة في دفترة لأن القائمة الواردة (${sales.pruneSkipped.listed}) أقل بكثير من المخزّن (${sales.pruneSkipped.stored})`);
  return parts.join(" · ");
}

/** partial = the run finished but left documents behind; exported for tests. */
export function runStatus(sales: { failed: number; returnsFailed?: number; pruneSkipped: unknown }): "ok" | "partial" {
  return sales.failed || sales.returnsFailed || sales.pruneSkipped ? "partial" : "ok";
}

async function doSync(): Promise<SyncResult> {
  if (!daftraConfigured()) throw new Error("Daftra is not configured");
  await query("UPDATE daftra_sync SET started_at=now(), message='جارٍ المزامنة…' WHERE id=1");
  // the run log (daftra_sync_runs) never stops a sync: a run that cannot be logged still runs
  const run = await query<{ id: string }>("INSERT INTO daftra_sync_runs DEFAULT VALUES RETURNING id").then(r => r.rows[0]?.id ?? null, () => null);
  const log = (sql: string, vals: unknown[]) => run ? query(sql, [...vals, run]).catch(e => console.error("daftra sync run log", e)) : Promise.resolve();
  try {
    const sales = await syncInvoices();
    const products = await listAll("products", "Product");
    // stock is read only: the balance Daftra holds, null when it sends none (Daftra spells the threshold «thershold»)
    const opt = (x: unknown) => x === null || x === undefined || x === "" || !Number.isFinite(Number(x)) ? null : Number(x);
    await replaceAll("daftra_products", ["id", "name", "code", "list_price", "active", "stock_balance", "track_stock", "low_stock", "min_price"],
      products.map(p => [num(p.id), String(p.name || "").trim(), String(p.product_code || ""), num(p.unit_price), String(p.deactivate) !== "1",
        opt(p.stock_balance), p.track_stock === undefined || p.track_stock === null ? null : String(p.track_stock) === "1" || p.track_stock === true, opt(p.low_stock_thershold ?? p.low_stock_threshold), opt(p.minimum_price)]));
    // every customer, also those never invoiced («الأوردرات»); a failure keeps the last list and never stops the sync
    await syncClients().catch(e => console.error("daftra clients", e));
    const result = { invoices: sales.count, updated: sales.updated, failed: sales.failed, products: products.length };
    // new Daftra customers become sales clinics (CRM only)
    await syncDaftraClinics().catch(e => console.error("clinic sync", e));
    await freezeSalesAttribution().catch(e => console.error("sales attribution freeze", e));
    const message = syncMessage(sales);
    await query("UPDATE daftra_sync SET finished_at=now(), ok=true, message=$1, invoices=$2 WHERE id=1", [message, sales.count]);
    await log(`UPDATE daftra_sync_runs SET finished_at=now(), status=$1, invoices=$2, updated=$3, failed=$4, returns_failed=$5, prune_skipped=$6, products=$7, message=$8,
        mirror_invoices=(SELECT count(*) FROM daftra_invoices), mirror_net=(SELECT COALESCE(sum(net),0) FROM daftra_invoices) WHERE id=$9`,
      [runStatus(sales), sales.count, sales.updated, sales.failed, sales.returnsFailed ?? 0, !!sales.pruneSkipped, products.length, message]);
    return result;
  } catch (e) {
    const message = String((e as Error).message).slice(0, 300);
    await query("UPDATE daftra_sync SET finished_at=now(), ok=false, message=$1 WHERE id=1", [message]).catch(() => {});
    await log("UPDATE daftra_sync_runs SET finished_at=now(), status='failed', message=$1 WHERE id=$2", [message]);
    throw e;
  }
}

/** Mirrors Daftra's customer list (id, name, city). An empty or cut-short list is not trusted. */
export async function syncClients() {
  const rows = (await listAll("clients", "Client")).map(c => [num(c.id),
    String(c.business_name || [c.first_name, c.last_name].filter(Boolean).join(" ")).trim(), String(c.city || "").trim(), String(c.suspend) !== "1"] as const).filter(r => r[0] && r[1]);
  const stored = (await query<{ n: number }>("SELECT count(*)::int n FROM daftra_clients")).rows[0].n;
  if (pruneBlocked(rows.length, stored)) throw new Error(`listed ${rows.length}, stored ${stored}`);
  await replaceAll("daftra_clients", ["id", "name", "city", "active"], rows.map(r => [...r]));
  await linkOrderClients();
  return rows.length;
}

/** Starts a background sync when the mirror is older than `maxAgeMin` (never blocks the page). */
export async function syncIfStale(maxAgeMin = 60) {
  if (!daftraConfigured() || running) return;
  const s = (await query("SELECT finished_at FROM daftra_sync WHERE id=1")).rows[0] as { finished_at: string | null } | undefined;
  const last = s?.finished_at ? new Date(s.finished_at).getTime() : 0;
  if (Date.now() - last > maxAgeMin * 60000) void syncDaftra().catch(e => console.error("daftra sync", e));
}
export const syncRunning = () => !!running;

/**
 * Upsert one clinic per Daftra customer seen in synced invoices (CRM only). A clinic merged into another is never
 * touched (nor reactivated), and a customer already linked to some other clinic (e.g. after a merge) is not re-created.
 */
export async function syncDaftraClinics() {
  const r = await query(`INSERT INTO clinics(name, city, daftra_client_id, source_key)
    SELECT DISTINCT ON (i.client_id) btrim(i.client_name), COALESCE(i.client_city, ''), i.client_id, 'daftra:' || i.client_id
    FROM daftra_invoices i WHERE i.client_id IS NOT NULL AND length(btrim(i.client_name)) > 0
      AND NOT EXISTS (SELECT 1 FROM clinics x WHERE x.daftra_client_id = i.client_id AND x.source_key IS DISTINCT FROM 'daftra:' || i.client_id)
    ORDER BY i.client_id, i.invoice_date DESC
    ON CONFLICT (source_key) DO UPDATE SET name = EXCLUDED.name, daftra_client_id = EXCLUDED.daftra_client_id, active = true
      WHERE clinics.merged_into IS NULL RETURNING id`);
  // keep the collections link pointing at the Daftra clinic
  await query(`UPDATE daftra_client_links l SET clinic_id = c.id FROM clinics c WHERE c.daftra_client_id = l.client_id AND l.clinic_id IS DISTINCT FROM c.id`);
  return r.rowCount ?? 0;
}
