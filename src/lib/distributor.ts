import { query } from "@/lib/db";
import { matchEnd, type Party } from "@/lib/distributor-core";
import { clinicsOfClientSql } from "@/lib/clinic-groups";

/**
 * Distributor invoices and their end customer (migration 129, rules in distributor-core). Reading only on the Daftra side:
 * nothing here writes to Daftra.
 */

/** Who an invoice can end at: every Daftra customer that is not a distributor (named as in Daftra and as its CRM clinics), then the CRM clinics with no Daftra customer. */
export async function endParties(): Promise<Party[]> {
  const [clients, clinics] = await Promise.all([
    query<{ id: string; name: string; clinics: string[] }>(`SELECT x.client_id::text id, x.name, ARRAY(SELECT c.name FROM clinics c WHERE c.id IN ${clinicsOfClientSql("x.client_id")}) clinics
      FROM (SELECT i.client_id, max(i.client_name) name FROM daftra_invoices i WHERE i.client_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM daftra_distributors d WHERE d.client_id=i.client_id) GROUP BY 1) x`),
    query<{ id: string; name: string }>(`SELECT c.id::text id, c.name FROM clinics c WHERE c.daftra_client_id IS NULL
      AND NOT EXISTS (SELECT 1 FROM daftra_client_links l WHERE l.clinic_id=c.id) AND NOT EXISTS (SELECT 1 FROM daftra_client_branches b WHERE b.clinic_id=c.id)`),
  ]);
  return [
    ...clients.rows.map(c => ({ key: `k${c.id}`, kind: "client" as const, id: c.id, names: [c.name, ...c.clinics].filter(Boolean) })),
    ...clinics.rows.map(c => ({ key: `c${c.id}`, kind: "clinic" as const, id: c.id, names: [c.name] })),
  ];
}

/**
 * Reads the notes of the distributors' invoices and keeps daftra_invoice_ends in step: a note that names one party gives an
 * 'auto' row; an 'auto' row whose note no longer names it is removed; a 'manual' row is left alone. One invoice, or all.
 */
export async function linkEnds(invoiceId?: number) {
  const inv = (await query<{ id: string; note: string; source: string | null }>(`SELECT i.id::text id, i.note, e.source FROM daftra_invoices i JOIN daftra_distributors d ON d.client_id=i.client_id
    LEFT JOIN daftra_invoice_ends e ON e.invoice_id=i.id WHERE ${invoiceId ? "i.id=$1" : "true"}`, invoiceId ? [invoiceId] : [])).rows.filter(i => i.source !== "manual");
  if (!inv.length) return { linked: 0, cleared: 0 };
  const parties = await endParties();
  let linked = 0, cleared = 0;
  for (const i of inv) {
    const m = matchEnd(i.note, parties);
    if (m.state === "matched") {
      await query(`INSERT INTO daftra_invoice_ends(invoice_id, client_id, clinic_id, source) VALUES($1, $2, $3, 'auto')
        ON CONFLICT (invoice_id) DO UPDATE SET client_id=EXCLUDED.client_id, clinic_id=EXCLUDED.clinic_id, set_at=now() WHERE daftra_invoice_ends.source='auto'`,
        [i.id, m.party.kind === "client" ? m.party.id : null, m.party.kind === "clinic" ? m.party.id : null]);
      linked++;
    } else if (i.source === "auto") { await query("DELETE FROM daftra_invoice_ends WHERE invoice_id=$1 AND source='auto'", [i.id]); cleared++; }
  }
  return { linked, cleared };
}

export type DistInvoice = { id: string; no: string; date: string; distributor: string; net: number; note: string; end: string | null; end_key: string | null; source: "auto" | "manual" | null; items: string };
/** The distributors' invoices of the last `days` days, the ones with no end customer first, and the parties one can pick. */
export async function distributorInvoices(days = 120) {
  const [rows, parties, dist] = await Promise.all([
    query<DistInvoice>(`SELECT i.id::text id, i.no, i.invoice_date::text AS date, i.client_name distributor, i.net::float8 net, i.note,
        COALESCE((SELECT max(x.client_name) FROM daftra_invoices x WHERE x.client_id=e.client_id), (SELECT c.name FROM clinics c WHERE c.id=e.clinic_id)) "end",
        CASE WHEN e.client_id IS NOT NULL THEN 'k' || e.client_id WHEN e.clinic_id IS NOT NULL THEN 'c' || e.clinic_id END end_key, e.source,
        COALESCE((SELECT string_agg(it.item || ' × ' || trim_scale(it.quantity), '، ' ORDER BY it.line) FROM daftra_invoice_items it WHERE it.invoice_id=i.id), '') items
      FROM daftra_invoices i JOIN daftra_distributors d ON d.client_id=i.client_id LEFT JOIN daftra_invoice_ends e ON e.invoice_id=i.id
      WHERE i.payment_status <> 3 AND i.invoice_date > CURRENT_DATE - $1::int ORDER BY (e.invoice_id IS NOT NULL), i.invoice_date DESC, i.id DESC LIMIT 200`, [days]),
    endParties(),
    query<{ name: string }>(`SELECT COALESCE((SELECT max(i.client_name) FROM daftra_invoices i WHERE i.client_id=d.client_id), '#' || d.client_id) name FROM daftra_distributors d ORDER BY 1`),
  ]);
  return { distributors: dist.rows.map(d => d.name), unknown: rows.rows.filter(r => !r.end_key).length, invoices: rows.rows,
    parties: parties.map(p => ({ key: p.key, name: p.names[0] })).sort((a, b) => a.name.localeCompare(b.name, "ar")) };
}

/** A person's choice for one distributor invoice: `key` is a party key (k<client> or c<clinic>); null goes back to what the note says. */
export async function setEnd(invoiceId: string, key: string | null, userId: string): Promise<string | null> {
  if (!/^\d+$/.test(invoiceId)) return "الفاتورة غير صحيحة";
  const ok = (await query("SELECT 1 FROM daftra_invoices i JOIN daftra_distributors d ON d.client_id=i.client_id WHERE i.id=$1", [invoiceId])).rowCount;
  if (!ok) return "هذه ليست فاتورة موزّع";
  if (key === null) { await query("DELETE FROM daftra_invoice_ends WHERE invoice_id=$1", [invoiceId]); await linkEnds(Number(invoiceId)); return null; }
  const party = (await endParties()).find(p => p.key === key);
  if (!party) return "العميل المختار غير موجود";
  await query(`INSERT INTO daftra_invoice_ends(invoice_id, client_id, clinic_id, source, set_by) VALUES($1, $2, $3, 'manual', $4)
    ON CONFLICT (invoice_id) DO UPDATE SET client_id=EXCLUDED.client_id, clinic_id=EXCLUDED.clinic_id, source='manual', set_by=EXCLUDED.set_by, set_at=now()`,
    [invoiceId, party.kind === "client" ? party.id : null, party.kind === "clinic" ? party.id : null, userId]);
  return null;
}
