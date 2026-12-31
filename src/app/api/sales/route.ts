import { NextResponse } from "next/server";
import { requireUser } from "@/lib/guard";
import { WITH_PRODUCTS } from "@/lib/house";
import { query } from "@/lib/db";
import { riyadhToday } from "@/lib/riyadh-day";
import { UUID_RE } from "@/lib/fmt";
import {
  TargetError, clinicInvoices, followView, isOwner, monthView, parsePeriod, periodRange, productsView, repMonthGoals,
  setAnnual, setClinics, setMonths, setRepMonth, targetVersions, teamView, yearView,
} from "@/lib/targets";
import { growthView, movementView } from "@/lib/growth";
import { repFollowDoctors, teamSamples, teamStages } from "@/lib/doctor-stages";
import { addDays } from "@/lib/fmt";

/**
 * The sales page's one API (lib/targets does the work).
 * GET ?view=follow|year|month|invoices|doctors[&rep=] — a rep sees only himself; the owner and the sales manager pick a rep.
 * GET ?view=team|products|targets|rep-goals|growth|movement|stages[&month=] · samples[&days=] — owner and sales manager.
 * POST {action:"annual"|"rep-month"} owner only (annual: `dry` previews the effect, `delete: true` is the only way to remove a target) · {action:"months"|"clinics"} the rep on his own products (current month on) or the owner.
 * The sales manager reads everything here and writes nothing (403).
 */
const bad = (error: string, status = 400) => NextResponse.json({ error }, { status });

export async function GET(req: Request) {
  const { user: u, denied } = await requireUser();
  if (denied) return denied;
  if (u.role !== "sales_rep" && u.role !== "admin") return bad("غير مسموح", 403);
  const sp = new URL(req.url).searchParams, today = riyadhToday(), view = sp.get("view") || "follow";
  const admin = u.role === "admin";
  try {
    if (view === "growth" || view === "movement") {
      if (!admin) return bad("غير مسموح", 403);
      if (view === "growth") return NextResponse.json(await growthView(today));
      const m = sp.get("month") || today.slice(0, 7);
      if (!/^20\d\d-(0[1-9]|1[0-2])$/.test(m) || m > today.slice(0, 7)) return bad("شهر غير صحيح");
      return NextResponse.json(await movementView(m, today));
    }
    if (view === "stages" || view === "samples") {
      if (!admin) return bad("غير مسموح", 403);
      if (view === "samples") {
        const days = [30, 90, 180, 365].includes(Number(sp.get("days"))) ? Number(sp.get("days")) : 90;
        return NextResponse.json({ days, ...(await teamSamples(addDays(today, -(days - 1)), today, today)) });
      }
      const m = sp.get("month") || today.slice(0, 7);
      if (!/^20\d\d-(0[1-9]|1[0-2])$/.test(m) || m > today.slice(0, 7)) return bad("شهر غير صحيح");
      return NextResponse.json(await teamStages(m, today));
    }
    if (view === "rep-goals") {
      if (!admin) return bad("غير مسموح", 403);
      const m = sp.get("month") || today.slice(0, 7);
      if (!/^20\d\d-(0[1-9]|1[0-2])$/.test(m)) return bad("شهر غير صحيح");
      return NextResponse.json({ ...(await repMonthGoals(m, today)), can_edit: isOwner(u) });
    }
    if (view === "target-versions") {
      // the versions of a product's annual target: the owner and the sales manager, who already read the targets
      if (!admin) return bad("غير مسموح", 403);
      return NextResponse.json({ versions: await targetVersions(Number(sp.get("year")) || Number(today.slice(0, 4)), String(sp.get("product") || "")) });
    }
    if (view === "team" || view === "products" || view === "targets") {
      if (!admin) return bad("غير مسموح", 403);
      if (view === "team") return NextResponse.json(await teamView(parsePeriod(sp, today), today));
      if (view === "products") return NextResponse.json(await productsView(parsePeriod(sp, today), today));
      const year = Number(sp.get("year")) || Number(today.slice(0, 4));
      const [y, reps] = await Promise.all([yearView(year, null, today), query<{ id: string; name: string }>(`SELECT id::text id, name FROM users u WHERE role='sales_rep' AND ${WITH_PRODUCTS} ORDER BY house, name`)]);
      return NextResponse.json({ ...y, reps: reps.rows, can_edit: isOwner(u) });
    }
    // rep views: a rep is always himself; the owner/manager names the rep
    const rep = admin ? String(sp.get("rep") || "") : u.id;
    if (!UUID_RE.test(rep)) return bad("اختر مندوبًا");
    const who = (await query<{ name: string }>("SELECT name FROM users WHERE id=$1 AND role='sales_rep'", [rep])).rows[0];
    if (!who) return bad("المندوب غير موجود", 404);
    const can_edit = admin ? isOwner(u) : true;
    if (view === "follow") return NextResponse.json({ ...(await followView(rep, parsePeriod(sp, today), today)), rep: { id: rep, name: who.name }, can_edit });
    if (view === "doctors") return NextResponse.json(await repFollowDoctors(rep, today));
    if (view === "year") return NextResponse.json({ ...(await yearView(Number(sp.get("year")) || Number(today.slice(0, 4)), rep, today)), rep: { id: rep, name: who.name }, can_edit, owner: isOwner(u) });
    if (view === "month") {
      const m = sp.get("month") || today.slice(0, 7);
      if (!/^20\d\d-(0[1-9]|1[0-2])$/.test(m)) return bad("شهر غير صحيح");
      return NextResponse.json({ ...(await monthView(rep, m, isOwner(u), today)), can_edit: can_edit && (isOwner(u) || m >= today.slice(0, 7)) });
    }
    if (view === "invoices") {
      const clinic = String(sp.get("clinic") || "");
      if (!UUID_RE.test(clinic) && !/^k\d{1,18}$/.test(clinic)) return bad("عيادة غير صحيحة");
      const [from, to] = periodRange(parsePeriod(sp, today));
      return NextResponse.json({ invoices: await clinicInvoices(rep, clinic, from, to > today ? today : to) });
    }
    return bad("طلب غير صحيح");
  } catch (e) {
    console.error("sales view", e);
    return bad("تعذر تحميل بيانات المبيعات", 500);
  }
}

export async function POST(req: Request) {
  const { user: u, denied } = await requireUser();
  if (denied) return denied;
  // the sales manager (and anyone but the owner and the reps) only reads
  if (!isOwner(u) && u.role !== "sales_rep") return bad("غير مسموح", 403);
  const b = await req.json().catch(() => null) as Record<string, unknown> | null;
  if (!b) return bad("طلب غير صحيح");
  const today = riyadhToday();
  try {
    if (b.action === "annual") return NextResponse.json({ ok: true, ...(await setAnnual(u, b as Parameters<typeof setAnnual>[1], today)) });
    if (b.action === "months") return NextResponse.json({ ok: true, ...(await setMonths(u, b as Parameters<typeof setMonths>[1], today)) });
    if (b.action === "rep-month") return NextResponse.json({ ok: true, ...(await setRepMonth(u, b as Parameters<typeof setRepMonth>[1], today)) });
    if (b.action === "clinics") return NextResponse.json({ ok: true, ...(await setClinics(u, b as Parameters<typeof setClinics>[1], today)) });
    return bad("طلب غير صحيح");
  } catch (e) {
    if (e instanceof TargetError) return bad(e.message, e.status);
    console.error("sales write", e);
    return bad("تعذر الحفظ", 500);
  }
}
