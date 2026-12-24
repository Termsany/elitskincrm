import { NextResponse } from "next/server";
import { openFollowups } from "@/lib/followups";
import { requireUser } from "@/lib/guard";
import { query } from "@/lib/db";
import { UUID_RE } from "@/lib/fmt";
import { lastVisitSql, visitDay } from "@/lib/rep-metrics";
import { freqJoin } from "@/lib/my-alerts";
import { riyadhToday } from "@/lib/riyadh-day";
import { scopeIds, scopeSql } from "@/lib/product-scope";


// What a rep should know at the clinic door: doctor profile, history, open follow-ups, today's plan, what to present.
export async function GET(req: Request) {
  const { user: u, denied } = await requireUser();
  if (denied) return denied;
  const id = new URL(req.url).searchParams.get("doctorId") || "";
  if (!UUID_RE.test(id)) return NextResponse.json({ error: "غير موجود" }, { status: 404 });
  // days since the last done visit (the rep's own; any rep's for an admin), in Riyadh days as on the doctors list
  const doctor = (await query(`SELECT d.id, d.name, d.clinic_name, d.city, d.specialty, d.classification, d.phone, pf.visits_per_month,
      ($2::date - ${visitDay("lv")})::int days_since
    FROM doctors d ${freqJoin()} LEFT JOIN LATERAL (SELECT ${lastVisitSql("d.id", u.role === "admin" ? undefined : "$3")} visited_at) lv ON true WHERE d.id=$1`,
    u.role === "admin" ? [id, riyadhToday()] : [id, riyadhToday(), u.id])).rows[0];
  if (!doctor) return NextResponse.json({ error: "غير موجود" }, { status: 404 });

  // a rep reads only his own visit notes; other reps' visits show date, products and samples without the notes
  const admin = u.role === "admin";
  const history = (await query(`SELECT v.id, v.visited_at, v.status::text status, CASE WHEN $3::boolean OR v.sales_rep_id=$2 THEN v.notes ELSE '' END notes, u.name rep_name, v.sales_rep_id=$2 mine,
      COALESCE((SELECT json_agg(json_build_object('product_id',pp.product_id,'name',p.name,'reaction',pp.reaction) ORDER BY p.name)
        FROM visit_presented_products pp JOIN products p ON p.id=pp.product_id WHERE pp.visit_id=v.id AND (v.sales_rep_id=$2 OR ${scopeSql("pp.product_id", 4)})),'[]'::json) presented,
      COALESCE((SELECT sum(vi.quantity) FROM visit_items vi WHERE vi.visit_id=v.id AND vi.kind='sample'),0)::int samples
    FROM visits v JOIN users u ON u.id=v.sales_rep_id WHERE v.doctor_id=$1 ORDER BY v.visited_at DESC LIMIT 5`, [id, u.id, admin, scopeIds(u)])).rows;

  // open follow-ups with their id, so the visit form can close them
  const followups = (await openFollowups(u.id, id)).slice(0, 5).map(f => ({ id: f.id, source: f.source, due: f.due, note: f.note }));

  const plan = (await query(`SELECT pi.id, pi.priority, COALESCE(pi.note,'') note, pi.product_id, pr.name product_name
    FROM plan_items pi JOIN plans p ON p.id=pi.plan_id LEFT JOIN products pr ON pr.id=pi.product_id
    WHERE p.user_id=$2 AND pi.doctor_id=$1 AND p.status::text<>'rejected' AND pi.planned_date=(now() AT TIME ZONE 'Asia/Riyadh')::date LIMIT 1`, [id, u.id])).rows[0] || null;

  // Suggest: planned product → assigned product → products the doctor liked → never presented to this doctor
  const liked = (await query<{ product_id: string }>(`SELECT pp.product_id, max(v.visited_at) last FROM visit_presented_products pp JOIN visits v ON v.id=pp.visit_id
    WHERE v.doctor_id=$1 AND pp.reaction='interested' GROUP BY 1 ORDER BY last DESC`, [id])).rows.map(r => r.product_id);
  const seen = new Set(history.flatMap((h: Record<string, unknown>) => (h.presented as Array<{ product_id: string }>).map(p => p.product_id)));
  const active = (await query<{ id: string }>(`SELECT id FROM products WHERE active AND ${scopeSql("id", 1)} ORDER BY sort_order, name`, [scopeIds(u)])).rows.map(r => r.id);
  const order = [plan?.product_id, ...u.product_ids, ...liked, ...active.filter(p => !seen.has(p))].filter((x): x is string => !!x && active.includes(x));
  const suggested = [...new Set(order)].slice(0, 3);

  const last = history[0] as Record<string, unknown> | undefined;
  const daysSince = doctor.days_since ?? null;
  // one-line brief: what matters about this doctor before walking in
  const ins = (await query<{ insights: { objections?: string[]; positives?: string[]; next?: string | null } | null }>("SELECT insights FROM visits WHERE doctor_id=$1 AND insights IS NOT NULL AND ($3::boolean OR sales_rep_id=$2) ORDER BY visited_at DESC LIMIT 1", [id, u.id, admin])).rows[0]?.insights || null;
  const OBJ: Record<string, string> = { price: "اعترض على السعر", competitor: "يتعامل مع منافس", stock: "لديه مشكلة مخزون", not_tried: "لم يجرّب بعد", side_effects: "قلق من النتيجة", no_interest: "غير مهتم", trust: "يحتاج دليلًا" };
  const likedNames = (await query<{ name: string }>(`SELECT DISTINCT p.name FROM visit_presented_products pp JOIN visits v ON v.id=pp.visit_id JOIN products p ON p.id=pp.product_id
    WHERE v.doctor_id=$1 AND pp.reaction='interested' AND v.visited_at > now() - interval '120 days' AND ${scopeSql("p.id", 2)} LIMIT 3`, [id, scopeIds(u)])).rows.map(r => r.name);
  const lastSamples = Number((last as Record<string, unknown> | undefined)?.samples || 0);
  const brief = [
    likedNames.length ? `مهتم بـ ${likedNames.join(" و")}` : null,
    lastSamples ? `أخذ ${lastSamples} عينة آخر مرة — اسأل عن النتيجة` : null,
    ...(ins?.objections || []).filter(o => OBJ[o]).slice(0, 2).map(o => OBJ[o]),
    followups.some(f => f.due <= riyadhToday()) ? "لديه متابعة مستحقة" : followups.length ? "لديه متابعة قادمة" : null,
    ins?.next ? `الخطوة: ${ins.next}` : null,
  ].filter(Boolean).join(" · ") || null;
  return NextResponse.json({ doctor, history, followups, plan, suggested, daysSince, brief });
}
