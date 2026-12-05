import { pool, query } from "@/lib/db";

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

/** Pure mapping of a sales invoice OR purchase invoice detail payload to our row + lines. Exported for tests. */
export function mapInvoice(inv: Json, kind: "sale" | "purchase" = "sale") {
  const P = kind === "sale" ? { items: "InvoiceItem", tax: "InvoiceTax", cf: "InvoiceCustomField", party: "client" } : { items: "PurchaseOrderItem", tax: "PurchaseOrderTax", cf: "PurchaseOrderCustomField", party: "supplier" };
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
      modified: String(inv.modified || ""),
    },
    lines: items.map((it, i) => {
      const lineTax = r2(num(it.summary_tax1) + num(it.summary_tax2));
      return { line: i + 1, product_id: it.product_id ? num(it.product_id) : null, item: String(it.item || "").trim(), quantity: num(it.quantity), unit_price: num(it.unit_price),
        discount: r2(num(it.calculated_discount)), net: r2(num(it.subtotal) - lineTax), tax: lineTax };
    }),
  };
}

/** Expense/income entry → net-of-VAT amount + VAT. */
export function mapCash(e: Json, kind: "expense" | "income") {
  const amount = num(e.amount), tax = r2(num(e.tax1_amount) + num(e.tax2_amount));
  const included = String(e.tax1_included) === "1" || String(e.tax2_included) === "1";
  return { id: num(e.id), kind, entry_date: isoDate(e.date), amount: r2(included ? amount - tax : amount), tax, account_id: e.journal_account_id ? num(e.journal_account_id) : null,
    vendor: String(e.vendor || "").trim(), note: String(e.note || "").trim(), modified: String(e.modified || "") };
}

let running: Promise<SyncResult> | null = null;
type SyncResult = { invoices: number; updated: number; failed: number; purchases: number; products: number; payments: number; entries: number };
/** Incremental sync of everything the finance hub needs. */
export function syncDaftra() {
  if (!running) running = doSync().finally(() => { running = null; });
  return running;
}

async function syncDocs(kind: "sale" | "purchase") {
  const T = kind === "sale" ? { list: "invoices", key: "Invoice", table: "daftra_invoices", items: "daftra_invoice_items", fk: "invoice_id" }
    : { list: "purchase_invoices", key: "PurchaseOrder", table: "daftra_purchases", items: "daftra_purchase_items", fk: "purchase_id" };
  const listed = (await listAll(T.list, T.key)).filter(x => String(x.type) === "0" && String(x.draft) !== "1")
    .map(x => ({ id: num(x.id), modified: String(x.modified || ""), date: isoDate(x.date) }));
  const known = new Map((await query<{ id: string; modified: string }>(`SELECT id, modified FROM ${T.table}`)).rows.map(r => [Number(r.id), r.modified] as [number, string]));
  let updated = 0, failed = 0;
  for (const x of listed.filter(l => known.get(l.id) !== l.modified)) {
    // one bad invoice (4xx, timeout, odd payload) must not stop the rest of the sync; its stored copy stays as it was
    try { if (await saveDoc(kind, T, x)) updated++; }
    catch (e) { failed++; console.error(`daftra ${T.list}/${x.id}`, e); }
  }
  // invoices whose detail failed are still in `listed`, so their rows are never pruned here
  const blocked = pruneBlocked(listed.length, known.size);
  if (!blocked) await query(`DELETE FROM ${T.table} WHERE NOT (id = ANY($1::bigint[]))`, [listed.map(x => x.id)]);
  else console.error(`daftra ${T.table}: prune skipped (${blocked}) — listed ${listed.length}, stored ${known.size}`);
  return { count: listed.length, updated, failed, pruneSkipped: blocked ? { listed: listed.length, stored: known.size } : null };
}

type DocKind = { list: string; key: string; table: string; items: string; fk: string };
async function saveDoc(kind: "sale" | "purchase", T: DocKind, x: { id: number; modified: string; date: string }) {
  const j = await get(`${T.list}/${x.id}.json`);
  const { row, lines } = mapInvoice(((j.data as Json)[T.key]) as Json, kind);
  if (x.date) row.invoice_date = x.date; row.modified = x.modified;   // list payload is authoritative (stable formats)
  if (!row.invoice_date) return false;
  const c = await pool.connect();
  try {
    await c.query("BEGIN");
    if (kind === "sale") await c.query(`INSERT INTO daftra_invoices(id,no,invoice_date,due_days,client_id,client_name,client_city,branch,payment_status,currency,net,tax,total,paid,unpaid,refund,modified,synced_at)
      VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,now())
      ON CONFLICT(id) DO UPDATE SET no=$2,invoice_date=$3,due_days=$4,client_id=$5,client_name=$6,client_city=$7,branch=$8,payment_status=$9,currency=$10,net=$11,tax=$12,total=$13,paid=$14,unpaid=$15,refund=$16,modified=$17,synced_at=now()`,
      [row.id, row.no, row.invoice_date, row.due_days, row.party_id, row.party_name, row.city, row.branch, row.payment_status, row.currency, row.net, row.tax, row.total, row.paid, row.unpaid, row.refund, row.modified]);
    else await c.query(`INSERT INTO daftra_purchases(id,no,invoice_date,due_days,supplier_id,supplier_name,payment_status,net,tax,total,paid,unpaid,refund,modified,synced_at)
      VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,now())
      ON CONFLICT(id) DO UPDATE SET no=$2,invoice_date=$3,due_days=$4,supplier_id=$5,supplier_name=$6,payment_status=$7,net=$8,tax=$9,total=$10,paid=$11,unpaid=$12,refund=$13,modified=$14,synced_at=now()`,
      [row.id, row.no, row.invoice_date, row.due_days, row.party_id, row.party_name, row.payment_status, row.net, row.tax, row.total, row.paid, row.unpaid, row.refund, row.modified]);
    await c.query(`DELETE FROM ${T.items} WHERE ${T.fk}=$1`, [row.id]);
    for (const l of lines) await c.query(`INSERT INTO ${T.items}(${T.fk},line,product_id,item,quantity,unit_price,discount,net,tax) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9)`, [row.id, l.line, l.product_id, l.item, l.quantity, l.unit_price, l.discount, l.net, l.tax]);
    await c.query("COMMIT");
    return true;
  } catch (e) { await c.query("ROLLBACK").catch(() => {}); throw e; } finally { c.release(); }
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

async function replaceAll(table: string, cols: string[], rows: unknown[][], where = "") {
  const c = await pool.connect();
  try {
    await c.query("BEGIN");
    // Serialize concurrent syncs on the same table and drop repeated ids (Daftra can repeat rows across pages).
    await c.query("SELECT pg_advisory_xact_lock(hashtext($1))", [`daftra:${table}`]);
    await c.query(`DELETE FROM ${table} ${where}`);
    const ph = cols.map((_, i) => `$${i + 1}`).join(",");
    const unique = [...new Map(rows.map(r => [String(r[0]), r])).values()];
    for (const r of unique) await c.query(`INSERT INTO ${table}(${cols.join(",")}) VALUES(${ph}) ON CONFLICT DO NOTHING`, r);
    await c.query("COMMIT");
  } catch (e) { await c.query("ROLLBACK").catch(() => {}); throw e; } finally { c.release(); }
}

/** Summary stored in daftra_sync.message, including any invoice that failed and a skipped clean-up. Exported for tests. */
export function syncMessage(sales: { count: number; failed: number; pruneSkipped: { listed: number; stored: number } | null }, entries: number) {
  const parts = [`تمت المزامنة — ${sales.count} فاتورة بيع، ${entries} مصروف/إيراد`];
  if (sales.failed) parts.push(`تعذّر جلب ${sales.failed} فاتورة وستُعاد محاولتها في المزامنة القادمة`);
  if (sales.pruneSkipped) parts.push(`تنبيه: لم تُحذف الفواتير غير الموجودة في دفترة لأن القائمة الواردة (${sales.pruneSkipped.listed}) أقل بكثير من المخزّن (${sales.pruneSkipped.stored})`);
  return parts.join(" · ");
}

async function doSync(): Promise<SyncResult> {
  if (!daftraConfigured()) throw new Error("Daftra is not configured");
  await query("UPDATE daftra_sync SET started_at=now(), message='جارٍ المزامنة…' WHERE id=1");
  try {
    const sales = await syncDocs("sale");
    const products = await listAll("products", "Product");
    await replaceAll("daftra_products", ["id", "name", "code", "list_price", "buy_price", "average_cost", "min_price", "stock", "track_stock", "active"],
      products.map(p => [num(p.id), String(p.name || "").trim(), String(p.product_code || ""), num(p.unit_price), num(p.buy_price), num(p.average_price), p.minimum_price ? num(p.minimum_price) : null, num(p.stock_balance), String(p.track_stock) === "1", String(p.deactivate) !== "1"]));
    const payments = await listAll("client_payments", "ClientPayment");
    await replaceAll("daftra_client_payments", ["id", "pay_date", "amount", "client_id", "invoice_id", "method", "status"],
      payments.filter(p => isoDate(p.date) && String(p.status) === "1").map(p => [num(p.id), isoDate(p.date), num(p.amount), p.client_id ? num(p.client_id) : null, p.invoice_id ? num(p.invoice_id) : null, String(p.payment_method || ""), String(p.status || "")]));
    const accounts = await listAll("journal_accounts", "JournalAccount");
    await replaceAll("daftra_accounts", ["id", "code", "name", "cat_id"], accounts.map(a => [num(a.id), String(a.code || ""), String(a.name || "").trim(), a.journal_cat_id ? num(a.journal_cat_id) : null]));
    const exp = (await listAll("expenses", "Expense")).map(e => mapCash(e, "expense")), inc = (await listAll("incomes", "Income")).map(e => mapCash(e, "income"));
    const entries = [...exp, ...inc].filter(e => e.entry_date);
    await replaceAll("daftra_cash_entries", ["id", "kind", "entry_date", "amount", "tax", "account_id", "vendor", "note", "modified"],
      entries.map(e => [e.id, e.kind, e.entry_date, e.amount, e.tax, e.account_id, e.vendor, e.note, e.modified]));
    const result = { invoices: sales.count, updated: sales.updated, failed: sales.failed, purchases: 0, products: products.length, payments: payments.length, entries: entries.length };
    // new Daftra customers become sales clinics (CRM only)
    await syncDaftraClinics().catch(e => console.error("clinic sync", e));
    await freezeSalesAttribution().catch(e => console.error("sales attribution freeze", e));
    await query("UPDATE daftra_sync SET finished_at=now(), ok=true, message=$1, invoices=$2 WHERE id=1", [syncMessage(sales, entries.length), sales.count]);
    return result;
  } catch (e) {
    await query("UPDATE daftra_sync SET finished_at=now(), ok=false, message=$1 WHERE id=1", [String((e as Error).message).slice(0, 300)]).catch(() => {});
    throw e;
  }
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
