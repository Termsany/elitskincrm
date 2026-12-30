import { greeting as greetingFor } from "@/lib/riyadh-day";
import { slowPart } from "@/lib/app-health";
import { SLOW_MS } from "@/lib/app-health-core";
import { query } from "@/lib/db";
import { pausedByTeamSql } from "@/lib/doctor-pauses";
import { overdueFollowupsSql } from "@/lib/followups";
import { enrichedVisits, summarize, todayBoard, riyadhToday } from "@/lib/visit-intel";
import { isDone, planAdherence } from "@/lib/rep-metrics";
import { PLAN_STATUS, planPeriodLabel } from "@/lib/plan-week-core";
import { groupsFor, overdueTaskSql, pendingDoctorRequestSql, pendingHrRequestSql, pendingPlanSql, pendingServiceRequestSql } from "@/lib/admin-pending";
import { dataGaps } from "@/lib/data-gaps";
import { A_UNVISITED_DAYS } from "@/lib/owner-alerts-core";
import { A_GAP } from "@/lib/dash-health";
import { morningSummary } from "@/lib/morning-summary";
import { addDays } from "@/lib/fmt";
import { visitClinicNameSql } from "@/lib/visit-clinic";

const PLAN_CASE = Object.entries(PLAN_STATUS).filter(([k]) => k !== "none" && k !== "pending").map(([k, v]) => `WHEN '${k}' THEN 'خطة ${v}'`).join(" ");

type Item = { id: string; title: string; owner: string | null; at: string; href: string; bulk?: boolean };
/** One kind of pending item; `noun` names one and several of them for the home's count line («3 مصروفات · 1 طلبية»). */
export type Group = { key: string; label: string; noun: [string, string]; icon: string; href: string; count: number; items: Item[]; bulk?: boolean };

/** Unicode isolates for SQL text: a Latin name between them does not reorder the Arabic around it ("متابعة Nasser · AL Manea - khobar · موعدها"). */
const FSI = "U&'\\2068'", PDI = "U&'\\2069'";

/**
 * Everything waiting for the owner, from every module: the one decisions queue (/work), which the home summarizes.
 * What counts as waiting comes from lib/admin-pending (shared with the bell and the report hub).
 */
export async function inbox(): Promise<Group[]> {
  const q = async (sql: string, vals: unknown[] = []) => (await query(sql, vals)).rows as Array<Record<string, any>>;
  const [plans, changes, signs, samples, doctorReqs, service, tasks, followups] = await Promise.all([
    q(`SELECT p.id::text id, p.period::text period, to_char(p.period_start,'DD/MM') start, u.name owner, p.created_at at,
        (SELECT count(*)::int FROM plan_items pi WHERE pi.plan_id=p.id) visits FROM plans p JOIN users u ON u.id=p.user_id WHERE ${pendingPlanSql("p")} ORDER BY p.created_at`)
      .then(rows => rows.map(r => ({ ...r, title: `خطة ${planPeriodLabel(r.period)} · ${r.start} · ${r.visits} زيارة` }))),
    q(`SELECT r.plan_id::text id, 'تعديل على خطة معتمدة' || CASE WHEN r.note<>'' THEN ' — ' || left(r.note,50) ELSE '' END title, u.name owner, r.created_at at FROM plan_edit_requests r JOIN users u ON u.id=r.requested_by WHERE r.status='pending' ORDER BY r.created_at`),
    q(`SELECT s.id::text id, CASE s.want WHEN 'stamp' THEN 'ختم' WHEN 'both' THEN 'توقيع وختم' ELSE 'توقيع' END || ' · ' || s.file_name title, u.name owner, s.created_at at FROM sign_requests s JOIN users u ON u.id=s.requested_by WHERE s.status='pending' ORDER BY s.created_at`),
    q(`SELECT vi.id::text id, vi.visit_id::text vid, CASE vi.kind::text WHEN 'order' THEN 'طلب' ELSE 'عينة' END || ' ' || p.name || ' × ' || vi.quantity || ' · ' || d.name title, u.name owner, vi.created_at at FROM visit_items vi JOIN visits v ON v.id=vi.visit_id JOIN products p ON p.id=vi.product_id JOIN doctors d ON d.id=v.doctor_id JOIN users u ON u.id=v.sales_rep_id WHERE vi.approval_status='pending' ORDER BY vi.created_at`),
    q(`SELECT d.id::text id, CASE WHEN d.kind='create' THEN 'إضافة طبيب: ' ELSE 'تعديل طبيب: ' END || COALESCE(NULLIF(d.payload->>'name',''),'طلب') title, u.name owner, d.created_at at FROM doctor_requests d JOIN users u ON u.id=d.requester_id WHERE ${pendingDoctorRequestSql("d")} ORDER BY d.created_at`),
    q(`SELECT r.id::text id, r.title, u.name owner, r.created_at at FROM service_requests r JOIN users u ON u.id=r.requester_id WHERE ${pendingServiceRequestSql("r")} ORDER BY r.created_at`),
    q(`SELECT t.id::text id, ${FSI} || t.title || ${PDI} || ' · موعدها ' || to_char(t.due_date,'DD/MM') title, NULL owner, t.created_at at FROM tasks t WHERE ${overdueTaskSql("$1::date", "t")} ORDER BY t.due_date`, [riyadhToday()]),
    q(`SELECT o.source || '-' || o.id id, 'متابعة ' || ${FSI} || o.doctor || ${PDI} || COALESCE(' · ' || ${FSI} || NULLIF(o.clinic,'') || ${PDI},'') || ' · موعدها ' || to_char(o.due,'DD/MM') title, o.rep_name owner, o.created_at at, o.doctor_id::text doctor_id
        FROM (${overdueFollowupsSql("$1::date")}) o ORDER BY o.due`, [riyadhToday()]),
  ]);
  const hr = await q(`SELECT r.id::text id, r.title, u.name owner, r.created_at at, (r.status IN ('pending','reopened','in_progress','deferred')) bulk FROM service_requests r JOIN users u ON u.id=r.requester_id
    WHERE ${pendingHrRequestSql("r")} ORDER BY r.created_at`).catch(() => []);
  const expenses = await q(`SELECT e.id::text id, c.name || ' · ' || to_char(e.amount, 'FM999,999,990.00') || ' ر.س' title, u.name owner, e.created_at at FROM expenses e JOIN users u ON u.id=e.rep_id JOIN expense_categories c ON c.id=e.category_id WHERE e.status='pending' ORDER BY e.created_at`).catch(() => []);
  const BULK = ["plans", "hr", "samples", "expenses"];
  const g = (key: string, label: string, noun: [string, string], icon: string, href: string, rows: Array<Record<string, any>>, link: (r: Record<string, any>) => string): Group =>
    ({ key, label, noun, icon, href, count: rows.length, bulk: BULK.includes(key), items: rows.slice(0, 30).map(r => ({ id: r.id, title: r.title, owner: r.owner, at: r.at, href: link(r), bulk: BULK.includes(key) && r.bulk !== false })) });
  return [
    g("hr", "طلبات الموظفين", ["طلب موظف", "طلبات موظفين"], "🌴", "/admin/requests#hr", hr, r => `/admin/requests?hr=${r.id}#hr`),
    g("plans", "خطط للاعتماد", ["خطة", "خطط"], "🗓️", "/plans", plans, r => `/plans?planId=${r.id}`),
    g("changes", "تعديلات على خطط", ["تعديل خطة", "تعديلات خطط"], "✎", "/plans", changes, r => `/plans?planId=${r.id}`),
    g("signs", "طلبات توقيع", ["طلب توقيع", "طلبات توقيع"], "🖋️", "/library?view=signreq", signs, () => "/library?view=signreq"),
    g("samples", "عينات وطلبيات", ["طلبية أو عينة", "طلبيات وعينات"], "🧪", "/visits?tab=visits", samples, r => `/visits?visit=${r.vid}`),
    g("expenses", "مصروفات للاعتماد", ["مصروف", "مصروفات"], "💵", "/expenses?tab=review", expenses, () => "/expenses?tab=review"),
    g("doctors", "طلبات أطباء", ["طلب طبيب", "طلبات أطباء"], "🩺", "/admin/requests#doctor-requests", doctorReqs, () => "/admin/requests#doctor-requests"),
    g("service", "طلبات خدمة", ["طلب خدمة", "طلبات خدمة"], "📨", "/admin/requests", service, r => `/admin/requests?request=${r.id}`),
    g("tasks", "مهام متأخرة", ["مهمة متأخرة", "مهام متأخرة"], "⏰", "/tasks?view=full", tasks, r => `/tasks?view=full&task=${r.id}`),
    g("followups", "متابعات متأخرة", ["متابعة متأخرة", "متابعات متأخرة"], "🔁", "/doctors?tag=followup", followups, r => `/doctors/${r.doctor_id}`),
  ].filter(x => x.count > 0);
}

/** The decisions queue as this viewer may see it: the sales manager never gets the owner's groups (lib/admin-pending). */
export const inboxFor = (manager: boolean) => inbox().then(gs => groupsFor(gs, manager));

export async function adminDashboard(userName: string, opts: { manager?: boolean; userId?: string } = {}) {
  const today = riyadhToday();
  const from14 = addDays(today, -13), weekStart = addDays(today, -6), prevEnd = addDays(today, -7);
  const year = Number(today.slice(0, 4)), month = today.slice(0, 7);
  // each block is timed: when the home is slow, «صحة النظام» names the block that held it
  const took: Record<string, number> = {}, t0 = performance.now();
  const timed = <T,>(name: string, p: Promise<T>) => p.finally(() => { took[name] = performance.now() - t0; });
  const [box, board, visits14, covDocs, activity, adhWeek, aGap] = await Promise.all([
    timed("القرارات", inboxFor(!!opts.manager)),
    timed("لوحة اليوم", todayBoard()),
    timed("زيارات 14 يومًا", enrichedVisits({ from: from14, to: today })),
    // coverage in doctors: active doctors per class, and how many had a done visit (by anyone) this month
    query<{ cls: string; total: number; visited: number }>(`SELECT upper(btrim(d.classification)) cls, count(*)::int total,
        count(*) FILTER (WHERE EXISTS (SELECT 1 FROM visits v WHERE v.doctor_id=d.id AND ${isDone("v")} AND v.visited_at >= $1::date))::int visited
      FROM doctors d WHERE COALESCE(d.status,'active')='active' AND upper(btrim(d.classification)) IN ('A','B','C') GROUP BY 1`, [`${month}-01`]),
    query(`SELECT * FROM (
        SELECT 'visit' kind, v.visited_at at, u.name who, 'زار ' || d.name || COALESCE(' · ' || NULLIF(${visitClinicNameSql()},''),'') what, '/visits?visit=' || v.id href FROM visits v JOIN users u ON u.id=v.sales_rep_id JOIN doctors d ON d.id=v.doctor_id WHERE ${isDone("v")}
        UNION ALL SELECT 'plan', p.created_at, u.name, CASE p.status::text WHEN 'pending' THEN 'أرسل خطة للاعتماد' ${PLAN_CASE} ELSE 'خطة' END, '/plans?planId=' || p.id FROM plans p JOIN users u ON u.id=p.user_id
        UNION ALL SELECT CASE WHEN l.signed THEN 'sign' ELSE 'file' END, l.created_at, u.name, CASE WHEN l.signed THEN 'وقّع ' ELSE 'رفع ' END || l.name, '/library?file=' || l.id FROM library_files l JOIN users u ON u.id=l.owner_id WHERE l.deleted_at IS NULL AND COALESCE(l.source_kind,'')<>'visit_report'
        UNION ALL SELECT 'signreq', s.created_at, u.name, 'طلب توقيع على ' || s.file_name, '/library?view=signreq' FROM sign_requests s JOIN users u ON u.id=s.requested_by
      ) x ORDER BY at DESC LIMIT 30`),
    planAdherence(weekStart, today),
    query(`SELECT count(*)::int n FROM doctors d WHERE d.status='active' AND upper(d.classification)='A'
        AND NOT ${pausedByTeamSql("d.id", "$1::date")}
        AND NOT EXISTS(SELECT 1 FROM visits v WHERE v.doctor_id=d.id AND ${isDone("v")} AND v.visited_at > now() - interval '${A_UNVISITED_DAYS} days')`, [today]),
  ]);
  const thisWeek = summarize(visits14.filter(v => v.day >= weekStart));
  const lastWeek = summarize(visits14.filter(v => v.day <= prevEnd));
  const coverage = ["A", "B", "C"].map(cls => covDocs.rows.find(r => r.cls === cls) ?? { cls, total: 0, visited: 0 }).filter(c => c.total > 0);
  const weekPlanned = adhWeek.reduce((a, x) => a + x.planned, 0), weekDone = adhWeek.reduce((a, x) => a + x.done, 0);

  // Smart insights — only things worth a manager's attention, most important first.
  const insights: Array<{ id?: string; tone: "red" | "amber" | "green" | "blue"; icon: string; title: string; text: string; href: string }> = [];
  const act = await query<{ id: string; name: string }>("SELECT id::text id, name FROM users WHERE active");
  const activeIds = new Set(act.rows.map(u => u.id)), activeNames = new Set(act.rows.map(u => u.name));
  const liveReps = thisWeek.reps.filter(r => activeIds.has(String(r.rep_id)));
  for (const r of liveReps.filter(r => r.redFlags >= 3).slice(0, 2))
    insights.push({ tone: "red", icon: "🚩", title: `${r.rep_name}: ${r.redFlags} زيارة تحتاج إلى مراجعة`, text: "سُجّلت بشكل جماعي من المكان نفسه أو بعيدًا عن العيادة هذا الأسبوع", href: `/visits?tab=visits&repId=${r.rep_id}&flag=review&period=7d` });
  if (weekPlanned >= 5 && weekDone / weekPlanned < 0.6) insights.push({ tone: "amber", icon: "🗓️", title: `الالتزام بالخطط ${Math.round(weekDone / weekPlanned * 100)}% فقط`, text: `${weekDone} زيارة من ${weekPlanned} مخططة نُفّذت خلال آخر 7 أيام`, href: "/plans" });
  if (aGap.rows[0]?.n) insights.push({ id: A_GAP, tone: "amber", icon: "🩺", title: `أطباء فئة A دون زيارة منذ ${A_UNVISITED_DAYS} يومًا: ${aGap.rows[0].n}`, text: "هؤلاء أهم أطبائك — يُستحسن إدراجهم في خطة الأسبوع القادم", href: "/doctors?tab=insights" });
  // the best average quality among reps with 3+ visits and no flags; no card when even the best is below 60
  const best = liveReps.filter(r => r.visits >= 3 && r.redFlags === 0).sort((a, b) => b.avgQuality - a.avgQuality)[0];
  if (best && best.avgQuality >= 60) insights.push({ tone: "green", icon: "🏆", title: `${best.rep_name} الأعلى جودة هذا الأسبوع`, text: `${best.visits} زيارة بمتوسط جودة ${best.avgQuality}/100 — يمكنك إرسال كلمة تشجيع له`, href: `/visits?tab=visits&repId=${best.rep_id}` });

  const greeting = greetingFor();
  const pendingTotal = box.reduce((a, g) => a + g.count, 0);
  const first = performance.now() - t0;
  const [gaps, morning] = await Promise.all([
    dataGaps(opts.userId || "00000000-0000-0000-0000-000000000000", year, opts).catch(e => { console.error("data gaps", e); return []; }).finally(() => { took["نواقص البيانات"] = performance.now() - t0 - first; }),
    morningSummary(today, pendingTotal, opts).catch(e => { console.error("morning", e); return null; }).finally(() => { took["ملخص الصباح"] = performance.now() - t0 - first; }),
  ]);
  const total = performance.now() - t0;
  if (total >= SLOW_MS) { const [part, ms] = Object.entries(took).sort((a, b) => b[1] - a[1])[0]; slowPart("/api/admin/dashboard", part, ms); }
  const active = board.board.filter(b => b.state === "active").length;
  return {
    greeting, name: userName.split(" ")[0], today,
    inbox: box, pendingTotal, gaps, morning,
    pulse: {
      today: { active, reps: board.board.length },
      quality: { week: thisWeek.kpi.avgQuality, lastWeek: lastWeek.kpi.avgQuality },
      visits: { week: thisWeek.kpi.visits, lastWeek: lastWeek.kpi.visits },
      coverage,
    },
    team: board.board.map(b => ({ rep_id: b.rep_id, rep_name: b.rep_name, state: b.state, visits: b.visits, planned: b.planned, done: b.done, startedAt: b.startedAt, lastAt: b.lastAt, openCheckins: b.openCheckins, redFlags: b.redFlags })),
    insights: insights.slice(0, 5),
    activity: activity.rows.filter(a => activeNames.has(String((a as { who: string }).who))).slice(0, 12),
  };
}

/** Global search for the command palette. */
export async function globalSearch(q: string, manager = false) {
  const like = `%${q.trim()}%`;
  if (q.trim().length < 2) return [];
  const [docs, reps, prods, files] = await Promise.all([
    query(`SELECT id::text id, name, COALESCE(clinic_name,'') || COALESCE(' · ' || NULLIF(city,''),'') sub, classification FROM doctors WHERE status='active' AND (name ILIKE $1 OR clinic_name ILIKE $1 OR phone ILIKE $1) ORDER BY name LIMIT 6`, [like]),
    query(`SELECT id::text id, name, COALESCE(email,'') sub FROM users WHERE role='sales_rep' AND active AND (name ILIKE $1 OR email ILIKE $1) ORDER BY name LIMIT 4`, [like]),
    query(`SELECT id::text id, name, COALESCE(category,'') sub FROM products WHERE name ILIKE $1 ORDER BY name LIMIT 4`, [like]),
    query(`SELECT id::text id, name, folder sub FROM library_files WHERE deleted_at IS NULL AND name ILIKE $1 AND ($2::boolean IS NOT TRUE OR visibility='team') ORDER BY created_at DESC LIMIT 5`, [like, manager]),
  ]);
  return [
    ...docs.rows.map(r => ({ kind: "doctor", icon: "🩺", title: r.name, sub: `${r.classification ? `${r.classification} · ` : ""}${r.sub}`, href: `/doctors?q=${encodeURIComponent(r.name)}` })),
    ...reps.rows.map(r => ({ kind: "rep", icon: "👤", title: r.name, sub: "ملفه وزياراته وخططه", href: `/admin/reps/${r.id}` })),
    ...prods.rows.map(r => ({ kind: "product", icon: "💊", title: r.name, sub: r.sub || "منتج", href: "/admin/products" })),
    ...files.rows.map(r => ({ kind: "file", icon: "📄", title: r.name, sub: `المكتبة · ${r.sub}`, href: `/library?file=${r.id}` })),
  ];
}
