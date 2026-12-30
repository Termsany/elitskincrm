import { NextResponse } from "next/server";
import { requireAdmin, requireOwner } from "@/lib/guard";
import { distributorInvoices, setEnd } from "@/lib/distributor";

/** The distributors' invoices and whose sale each one is (lib/distributor). The owner and the sales manager read. */
export async function GET() {
  const { denied } = await requireAdmin();
  if (denied) return denied;
  return NextResponse.json(await distributorInvoices());
}

/** The owner names the end customer of one distributor invoice: { invoice_id, key } — key null goes back to what the note says. Nothing is written to Daftra. */
export async function POST(req: Request) {
  const { user, denied } = await requireOwner();
  if (denied) return denied;
  const b = await req.json().catch(() => null) as { invoice_id?: unknown; key?: unknown } | null;
  if (!b) return NextResponse.json({ error: "بيانات غير صالحة" }, { status: 400 });
  const key = b.key === null || b.key === "" ? null : String(b.key);
  if (key !== null && !/^[kc][0-9a-f-]+$/i.test(key)) return NextResponse.json({ error: "العميل المختار غير صحيح" }, { status: 400 });
  const err = await setEnd(String(b.invoice_id ?? ""), key, user.id);
  return err ? NextResponse.json({ error: err }, { status: 400 }) : NextResponse.json({ ok: true });
}
