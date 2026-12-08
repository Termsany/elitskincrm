import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import pg from "pg";
import { needsVisit, NEEDS_VISIT_MAX, profileViewer } from "@/lib/rep-profile-core";
import { pickTab } from "@/app/admin/reps/[id]/tabs";
import { A_UNVISITED_DAYS } from "@/lib/owner-alerts-core";

/* ───────────── «ملف المندوب»: pure rules ───────────── */

const doc = (name: string, cls: string, days: number, gap: number, planned: string | null = null) =>
  ({ id: name, name, classification: cls, days_since: days, gap_days: gap, next_planned: planned });

describe("who opens the rep profile and which tab", () => {
  it("the owner and the sales manager; a rep never", () => {
    expect(profileViewer({ role: "admin" })).toBe("owner");
    expect(profileViewer({ role: "admin", manager: true })).toBe("manager");
    expect(profileViewer({ role: "sales_rep" })).toBeNull();
    expect(profileViewer(null)).toBeNull();
  });
  it("the custody and account tabs («إدارة») are the owner's; anything else falls back to «الملف»", () => {
    expect(pickTab("account", true)).toBe("account");
    expect(pickTab("custody", true)).toBe("custody");
    expect(pickTab("account", false)).toBe("overview");
    expect(pickTab("custody", false)).toBe("overview");
    expect(pickTab("coaching", false)).toBe("coaching");
    expect(pickTab("nope", true)).toBe("overview");
    expect(pickTab(undefined, false)).toBe("overview");
  });
});

describe("doctors that need a visit (needsVisit)", () => {
  it("class A at 14 days or more first, longest wait first; then the others by how far past their gap", () => {
    const r = needsVisit([doc("B far", "B", 40, 15), doc("A 20", "a", A_UNVISITED_DAYS + 6, A_UNVISITED_DAYS - 1), doc("C near", "C", 31, 30), doc("A 30", "A", 30, A_UNVISITED_DAYS - 1)]);
    expect(r.rows.map(x => x.name)).toEqual(["A 30", "A 20", "B far", "C near"]);
    expect(r.rows.map(x => x.a)).toEqual([true, true, false, false]);
  });
  it("leaves out doctors already in an upcoming plan, as the doctors page «متأخرون» does, and caps the rows", () => {
    const many = Array.from({ length: 12 }, (_, i) => doc(`B${i}`, "B", 20 + i, 15));
    const r = needsVisit([...many, doc("A planned", "A", 50, 13, "2031-01-05")]);
    expect(r.total).toBe(12);
    expect(r.rows).toHaveLength(NEEDS_VISIT_MAX);
    expect(r.rows.some(x => x.name === "A planned")).toBe(false);
    expect(r.rows[0].name).toBe("B11");
  });
});

/* ───────────── against PostgreSQL: one connection, everything rolled back ───────────── */

const h = vi.hoisted(() => ({ c: null as pg.PoolClient | null, user: null as null | { id: string; role: string; name: string; email: string; manager?: boolean } }));
vi.mock("@/lib/db", () => {
  const query = (t: string, v?: unknown[]) => h.c!.query(t, v);
  return { query, pool: { query } };
});
vi.mock("@/lib/session", () => ({ getCurrentUser: async () => h.user }));
// the page's shell and client view are not under test: the props the page hands them are
vi.mock("@/components/AppShell", () => ({ AppShell: (p: object) => p }));
vi.mock("@/app/admin/reps/[id]/RepProfile", () => ({ default: (p: object) => p }));

const url = process.env.DATABASE_URL;
const db = url ? new pg.Pool({ connectionString: url, max: 1 }) : null;
const reachable = db ? await db.query("SELECT 1 FROM coaching_rides LIMIT 0").then(() => true, () => false) : false;

describe.skipIf(!reachable)("the rep profile against PostgreSQL (rolled back)", async () => {
  const { repOverview } = await import("@/lib/rep-profile");
  const { default: RepPage } = await import("@/app/admin/reps/[id]/page");
  const { riyadhToday } = await import("@/lib/riyadh-day");
  const today = riyadhToday();
  const ids = {} as Record<"owner" | "manager" | "rep" | "other" | "docA" | "docB" | "docPlanned" | "docFresh", string>;
  const as = (k: "owner" | "manager" | "rep") => {
    h.user = k === "manager" ? { id: ids.manager, role: "admin", name: "M", email: "m", manager: true } : { id: ids[k], role: k === "owner" ? "admin" : "sales_rep", name: k, email: k };
  };
  type Props = { row: Record<string, unknown>; owner: boolean; data: { tab: string } };
  const open = async (tab?: string, id = ids.rep) => {
    const el = await RepPage({ params: Promise.resolve({ id }), searchParams: Promise.resolve({ tab }) }) as unknown as { props: { children: { props: Props } } };
    return el.props.children.props;
  };

  beforeAll(async () => {
    h.c = await db!.connect();
    const q = (s: string, v: unknown[] = []) => h.c!.query(s, v).then(r => r.rows[0]?.id as string);
    await h.c.query("BEGIN");
    ids.owner = await q("INSERT INTO users(name,email,password_hash,role) VALUES('P Owner','p-owner@test.local','x','admin') RETURNING id");
    ids.manager = await q("INSERT INTO users(name,email,password_hash,role,job_title) VALUES('P Manager','p-mgr@test.local','x','admin','SALES MANAGER') RETURNING id");
    ids.rep = await q("INSERT INTO users(name,email,password_hash,role) VALUES('P Rep','p-rep@test.local','x','sales_rep') RETURNING id");
    ids.other = await q("INSERT INTO users(name,email,password_hash,role) VALUES('P Other','p-other@test.local','x','sales_rep') RETURNING id");
    ids.docA = await q("INSERT INTO doctors(name,status,classification,city) VALUES('د. أ متأخر','active','A','الخبر') RETURNING id");
    ids.docB = await q("INSERT INTO doctors(name,status,classification,city) VALUES('د. ب متأخر','active','B','الخبر') RETURNING id");
    ids.docPlanned = await q("INSERT INTO doctors(name,status,classification) VALUES('د. أ في الخطة','active','A') RETURNING id");
    ids.docFresh = await q("INSERT INTO doctors(name,status,classification) VALUES('د. أ حديث','active','A') RETURNING id");
    const visit = (doctor: string, daysAgo: number, notes = "زيارة متابعة للطبيب") => h.c!.query(
      "INSERT INTO visits(doctor_id,sales_rep_id,visited_at,notes,status) VALUES($1,$2,now() - make_interval(days => $3::int),$4,'completed')", [doctor, ids.rep, daysAgo, notes]);
    await visit(ids.docA, A_UNVISITED_DAYS + 6, "عرض المنتج على الطبيب");
    await visit(ids.docB, 60);
    await visit(ids.docPlanned, 40);
    await visit(ids.docFresh, 3, "زيارة قصيرة للعيادة");
    const plan = await q("INSERT INTO plans(user_id,period,period_start,period_end,status) VALUES($1,'weekly','2031-07-06','2031-07-12','approved') RETURNING id", [ids.rep]);
    await h.c.query("INSERT INTO plan_items(plan_id,doctor_id,planned_date,priority,sort_order) VALUES($1,$2,'2031-07-07','medium',0)", [plan, ids.docPlanned]);
    const cat = await q("SELECT id FROM expense_categories LIMIT 1");
    await h.c.query("INSERT INTO expenses(rep_id,category_id,expense_date,amount,status) VALUES($1,$2,$3,250,'approved')", [ids.rep, cat, today]);
  });
  afterAll(async () => { h.user = null; await h.c?.query("ROLLBACK"); h.c?.release(); await db?.end(); });

  it("«الملف»: class-A doctors at 14+ days first, planned ones left out; the last visits and the cities he worked in", async () => {
    const v = await repOverview(ids.rep, today, { id: ids.owner, kind: "owner" });
    expect(v.needs.rows.map(d => d.id)).toEqual([ids.docA, ids.docB]);
    expect(v.needs.rows[0]).toMatchObject({ a: true, days_since: A_UNVISITED_DAYS + 6 });
    expect(v.needs.total).toBe(2);
    expect(v.recent[0]).toMatchObject({ doctor_id: ids.docFresh, notes: "زيارة قصيرة للعيادة", done: true });
    expect(v.cities).toEqual(["الخبر"]);
    expect(v.goal).toBeNull();
    expect(v.rides).toEqual([]);
  });

  it("a rep cannot open a rep's profile, his own or another's", async () => {
    as("rep");
    await expect(open()).rejects.toThrow(/NEXT_REDIRECT/);
    await expect(open(undefined, ids.other)).rejects.toThrow(/NEXT_REDIRECT/);
  });

  it("the owner gets the rep's expenses and the «إدارة» tabs", async () => {
    as("owner");
    const p = await open("account");
    expect(p.owner).toBe(true);
    expect(p.data.tab).toBe("account");
    expect(p.row.expenses).toBe(250);
  });

  it("the sales manager gets «الملف» without the rep's expenses, and never the custody or the account and HR file", async () => {
    as("manager");
    const p = await open();
    expect(p.owner).toBe(false);
    expect(p.data.tab).toBe("overview");
    expect(p.row).not.toHaveProperty("expenses");
    expect(p.row).not.toHaveProperty("returns");
    expect(JSON.stringify(p)).not.toMatch(/salary|custody|"pay"|leave/);
    for (const tab of ["account", "custody"]) expect((await open(tab)).data.tab).toBe("overview");
  });
});
