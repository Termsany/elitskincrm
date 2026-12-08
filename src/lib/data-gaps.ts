import { query } from "@/lib/db";
import { clinicsOfClientSql } from "@/lib/clinic-groups";
import { annualByRep } from "@/lib/targets";

/** Missing setup data the admin should fill (each item links to where it is fixed). Salary, hire-date (HR) and Daftra lines are hidden from the sales manager. */
export type Gap = { key: string; tone: "red" | "amber" | "blue"; title: string; text: string; href: string; names?: string[]; deactivate?: Array<{ id: string; name: string; email: string }> };

/** «3 مناديب»، «مندوبان»، «12 مندوبًا»: Arabic counted nouns for the gap titles. */
const counted = (n: number, [one, two, few, many]: readonly [string, string, string, string]) => n === 1 ? `${one} واحد` : n === 2 ? two : `${n} ${n <= 10 ? few : many}`;
const REP = ["مندوب", "مندوبان", "مناديب", "مندوبًا"] as const, CLIENT = ["عميل", "عميلان", "عملاء", "عميلًا"] as const, DOC = ["طبيب", "طبيبان", "أطباء", "طبيبًا"] as const;

export async function dataGaps(meId: string, year: number, opts: { manager?: boolean } = {}): Promise<Gap[]> {
  const q = async <T extends Record<string, unknown>>(sql: string, v: unknown[] = []) => (await query<T>(sql, v)).rows;
  const [reps, unlinked, docs, idle, noBranch] = await Promise.all([
    q<{ id: string; name: string; salary: number; hire_date: string | null; has_product: boolean }>(`SELECT u.id, u.name, COALESCE(u.salary,0)::float8 salary, u.hire_date::text hire_date,
        EXISTS (SELECT 1 FROM products p WHERE p.rep_id=u.id AND p.active) has_product
      FROM users u WHERE u.role='sales_rep' AND u.active ORDER BY u.name`).then(async rows => {
        const t = await annualByRep(year, rows.map(r => r.id));
        return rows.map(r => ({ ...r, target: t.get(r.id)?.amount || null }));
      }),
    q<{ n: number; value: number }>(`SELECT count(DISTINCT i.client_id)::int n, COALESCE(sum(i.total),0)::float8 value FROM daftra_invoices i
      WHERE NOT EXISTS (SELECT 1 FROM daftra_client_links l WHERE l.client_id=i.client_id AND l.clinic_id IS NOT NULL)`).catch(() => [{ n: 0, value: 0 }]),
    q<{ nocls: number; noclinic: number }>(`SELECT count(*) FILTER (WHERE COALESCE(classification,'')='')::int nocls, count(*) FILTER (WHERE clinic_id IS NULL)::int noclinic
      FROM doctors WHERE COALESCE(status,'active')='active'`),
    q<{ id: string; name: string; email: string; role: string }>(`SELECT id, name, email, role FROM users WHERE active AND last_login_at IS NULL AND created_at < now() - interval '3 days' AND id <> $1 ORDER BY role, name`, [meId]),
    q<{ n: number; names: string[] }>(`SELECT count(*)::int n, (array_agg(name ORDER BY name))[1:6] names FROM (SELECT i.client_id, max(i.client_name) name FROM daftra_invoices i GROUP BY i.client_id) k
      WHERE NOT EXISTS (SELECT 1 FROM doctors d WHERE d.clinic_id IN ${clinicsOfClientSql("k.client_id")})`).catch(() => [{ n: 0, names: [] }]),
  ]);
  const out: Gap[] = [];
  const names = (f: (r: (typeof reps)[number]) => boolean) => reps.filter(f).map(r => r.name);
  const firstId = (f: (r: (typeof reps)[number]) => boolean) => reps.find(f)?.id;
  const noTarget = (r: (typeof reps)[number]) => !r.target;
  if (reps.some(noTarget)) out.push({ key: "targets", tone: "red", title: `${counted(names(noTarget).length, REP)} دون هدف ${year}`, text: "دون هدف لا تظهر نسبة التحقيق ولا المقارنة في التقارير", href: "/sales?tab=targets", names: names(noTarget) });
  const noProduct = (r: (typeof reps)[number]) => !r.has_product;
  if (reps.some(noProduct)) out.push({ key: "product", tone: "red", title: `${counted(names(noProduct).length, REP)} دون منتج`, text: "تُحتسب مبيعات دفترة وأهدافها للمندوب المسؤول عن المنتج", href: "/sales?tab=links", names: names(noProduct) });
  if (!opts.manager) {
    const noSalary = (r: (typeof reps)[number]) => !(r.salary > 0);
    if (reps.some(noSalary)) out.push({ key: "salary", tone: "amber", title: `${counted(names(noSalary).length, REP)} دون راتب`, text: "يظهر خصم الإجازة بدون راتب والسلف صفرًا", href: `/admin/reps/${firstId(noSalary)}?tab=account`, names: names(noSalary) });
  }
  const noHire = (r: (typeof reps)[number]) => !r.hire_date;
  if (!opts.manager && reps.some(noHire)) out.push({ key: "hire", tone: "amber", title: `${counted(names(noHire).length, REP)} دون تاريخ تعيين`, text: "يُحتسب رصيد الإجازة 21 يومًا افتراضيًا حتى يُسجَّل تاريخ التعيين", href: `/admin/reps/${firstId(noHire)}?tab=account`, names: names(noHire) });
  if (!opts.manager && unlinked[0]?.n) out.push({ key: "daftra", tone: "amber", title: `${counted(unlinked[0].n, CLIENT)} في دفترة دون عيادة`, text: "لن تعمل عليه مشتريات العيادة وتنبيه «تتراجع»", href: "/sales?tab=settings" });
  if (!opts.manager && noBranch[0]?.n) out.push({ key: "branches", tone: "amber", title: `${counted(noBranch[0].n, CLIENT)} في دفترة دون فروع تضم أطباء`, text: "اربط فروع كل عميل (مثل HOSN yarmouk و HOSN Dahran) ليظهر حسابه لدى أطباء الفروع", href: "/sales?tab=settings", names: noBranch[0].names?.slice(0, 4) });
  if (docs[0]?.nocls) out.push({ key: "class", tone: "blue", title: `${counted(docs[0].nocls, DOC)} دون فئة`, text: "تحدد الفئة معدل تكرار زيارة الطبيب", href: "/doctors" });
  if (docs[0]?.noclinic) out.push({ key: "clinic", tone: "blue", title: `${counted(docs[0].noclinic, DOC)} دون عيادة`, text: "ربطه بالعيادة يُظهر حسابها من دفترة في صفحته", href: "/doctors" });
  const idleReps = idle.filter(u => u.role === "sales_rep"), idleAdmins = idle.filter(u => u.role === "admin");
  if (idleReps.length) out.push({ key: "idle-reps", tone: "red", title: `${counted(idleReps.length, REP)} دون أي دخول إلى البرنامج`, text: "أرسل له البريد الإلكتروني وكلمة المرور من ملفه في «المناديب»، قسم الحساب", href: "/admin/reps", names: idleReps.map(u => u.name) });
  if (!opts.manager && idleAdmins.length) out.push({ key: "idle-admins", tone: "blue", title: idleAdmins.length === 1 ? "حساب مدير غير مستخدم" : `حسابات مدير غير مستخدمة (${idleAdmins.length})`, text: "حسابات بصلاحيات كاملة لا يستخدمها أحد — الأفضل أمنيًا إغلاقها", href: "/admin/reps", deactivate: idleAdmins.map(u => ({ id: u.id, name: u.name, email: u.email })) });
  return out;
}
