import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ session: vi.fn() }));
vi.mock("@/lib/session", () => ({ getCurrentUser: mocks.session }));
vi.mock("@/lib/visit-insights", async o => ({ ...(await o<typeof import("@/lib/visit-insights")>()), analyzeVisit: vi.fn(async () => {}) }));
import { TEST_DB, dbSkipNote } from "./helpers/test-db";

describe.skipIf(!TEST_DB.ok)(`a doctor in more than one clinic${dbSkipNote}`, () => {
  let db: typeof import("@/lib/db"); let owner = "", rep = "", main = "", second = "", far = "", product = ""; const docs: string[] = [], visits: string[] = [];
  const tag = `عيادات ${Date.now() % 1000000}`;
  const asOwner = () => mocks.session.mockResolvedValue({ id: owner, role: "admin", name: "المالك", product_ids: [] });
  const asRep = () => mocks.session.mockResolvedValue({ id: rep, role: "sales_rep", name: "مندوب", product_ids: [product] });
  const one = async <T>(sql: string, v: unknown[] = []) => (await db.query<{ x: T }>(sql, v)).rows[0]?.x;
  const clinics = async (method: "GET" | "POST" | "DELETE", doctor: string, arg?: unknown) => {
    const route = await import("@/app/api/admin/doctors/[id]/clinics/route");
    const req = new Request(`http://x/${method === "DELETE" ? `?clinicId=${arg}` : ""}`, { method, ...(method === "POST" ? { body: JSON.stringify(arg) } : {}) });
    const r = await route[method](req, { params: Promise.resolve({ id: doctor }) });
    return { status: r.status, body: await r.json() };
  };
  const visit = async (doctor: string, daysAgo: number, extra: Record<string, unknown> = {}) => {
    const { POST } = await import("@/app/api/visits/route");
    const r = await POST(new Request("http://x", { method: "POST", body: JSON.stringify({ doctorId: doctor, notes: "ملاحظة اختبار لعيادات الطبيب", status: "completed", idempotencyKey: crypto.randomUUID(),
      visitedAt: new Date(Date.now() - daysAgo * 864e5 - 6e4).toISOString(), ...extra }) }));
    const j = await r.json() as { id?: string; error?: unknown };
    if (j.id) visits.push(j.id);
    return { status: r.status, ...j };
  };
  const at = (id: string) => one<string | null>("SELECT clinic_id::text x FROM visits WHERE id=$1", [id]);
  const report = async (clinic: string) => {
    const { GET } = await import("@/app/api/admin/reports/clinic/route");
    return await (await GET(new Request(`http://x/?id=${clinic}`))).json() as { doctors: Array<{ name: string; visits: number }>; recentVisits?: unknown[]; visits?: unknown[] };
  };

  beforeAll(async () => {
    db = await import("@/lib/db");
    owner = (await one<string>("SELECT id x FROM users WHERE email='admin@test.local'"))!;
    rep = (await one<string>("SELECT id x FROM users WHERE email='rep1@test.local'"))!;
    product = (await one<string>("INSERT INTO products(name, active, rep_id) VALUES($1, true, $2) RETURNING id x", [tag, rep]))!;
    for (const [i, c] of [["1", "الدمام"], ["2", "الخبر"], ["3", "الرياض"]]) docs.push((await one<string>("INSERT INTO doctors(name, clinic_name, city) VALUES($1,$2,$3) RETURNING id x", [`${tag} ${i}`, `${tag} عيادة ${i}`, c]))!);
    [main, second, far] = await Promise.all(docs.map(async d => (await one<string>("SELECT clinic_id::text x FROM doctors WHERE id=$1", [d]))!));
  });
  afterAll(async () => {
    await db.query("DELETE FROM visits WHERE doctor_id = ANY($1::uuid[])", [docs]);
    await db.query("DELETE FROM merge_log WHERE drop_id = ANY($1::uuid[])", [[...docs, second, far]]);
    await db.query("UPDATE doctors SET merged_into=NULL WHERE id = ANY($1::uuid[])", [docs]);
    await db.query("DELETE FROM doctors WHERE id = ANY($1::uuid[])", [docs]);
    await db.query("UPDATE clinics SET merged_into=NULL WHERE name LIKE $1", [`${tag}%`]);
    await db.query("DELETE FROM clinics WHERE name LIKE $1", [`${tag}%`]);
    await db.query("DELETE FROM products WHERE id=$1", [product]);
  });

  it("only the owner and the sales manager change the clinics", async () => {
    asRep();
    expect((await clinics("GET", docs[0])).status).toBe(403);
    expect((await clinics("POST", docs[0], { clinicId: second })).status).toBe(403);
    expect((await clinics("DELETE", docs[0], second)).status).toBe(403);
  });
  it("adds an existing clinic or a new one, never the main one or a missing one", async () => {
    asOwner();
    expect((await clinics("GET", docs[0])).body.options.map((o: { id: string }) => o.id)).toContain(second);
    expect((await clinics("POST", docs[0], { clinicId: second })).body.clinics).toEqual([
      { id: main, name: `${tag} عيادة 1`, city: "الدمام", main: true }, { id: second, name: `${tag} عيادة 2`, city: "الخبر", main: false }]);
    expect((await clinics("GET", docs[0])).body.options.map((o: { id: string }) => o.id)).not.toContain(second);
    expect((await clinics("POST", docs[0], { clinicId: main })).status).toBe(409);
    expect((await clinics("POST", docs[0], { clinicId: crypto.randomUUID() })).status).toBe(404);
    expect((await clinics("POST", docs[0], { name: "x" })).status).toBe(400);
    // the name and city of an existing clinic give that clinic, not a copy
    expect((await clinics("POST", docs[0], { name: ` ${tag}  عيادة 3 `, city: "الرياض" })).body.clinics.map((c: { id: string }) => c.id)).toContain(far);
    expect((await clinics("DELETE", docs[0], far)).status).toBe(200);
    expect(await one<number>("SELECT count(*)::int x FROM audit_logs WHERE entity_id=$1 AND action IN ('add_clinic','remove_clinic')", [docs[0]])).toBe(3);
  });
  it("a visit belongs to the clinic the rep chose; the main clinic is stored as before", async () => {
    asRep();
    const a = await visit(docs[0], 1), b = await visit(docs[0], 2, { clinicId: second }), c = await visit(docs[0], 3, { clinicId: main });
    expect([await at(a.id!), await at(b.id!), await at(c.id!)]).toEqual([null, second, null]);
    // one visit a day per doctor, whichever clinic
    expect((await visit(docs[0], 2, { clinicId: main })).status).toBe(409);
    // the doctor never worked there
    expect((await visit(docs[1], 1, { clinicId: far })).status).toBe(400);
    // the link was removed while the visit waited on the iPad
    const late = await visit(docs[0], 4, { clinicId: far });
    expect(await at(late.id!)).toBe(far);
  });
  it("each clinic's report counts its own visits and lists the doctor", async () => {
    asOwner();
    const [m, s] = [await report(main), await report(second)];
    expect(m.doctors.find(d => d.name === `${tag} 1`)?.visits).toBe(2);
    expect(s.doctors.find(d => d.name === `${tag} 1`)?.visits).toBe(1);
    const { hubDoctors } = await import("@/lib/doctors-hub");
    const all = await hubDoctors({ id: owner, role: "admin" }, 30, null);
    expect(all.filter(d => d.id === docs[0]).map(d => [d.visits, d.clinics?.length])).toEqual([[4, 2]]);
    expect(all.find(d => d.id === docs[1])!.clinics).toBeNull();
    const { enrichedVisits } = await import("@/lib/visit-intel");
    const day = (n: number) => new Date(Date.now() - n * 864e5).toISOString().slice(0, 10);
    const v = (await enrichedVisits({ from: day(6), to: day(-1) } as never)).filter(x => x.doctor_id === docs[0]);
    expect(v.map(x => x.city).sort()).toEqual(["الخبر", "الدمام", "الدمام", "الرياض"].sort());
  });
  it("a sample and an order count for the clinic they were in", async () => {
    asRep();
    const v = await visit(docs[0], 5, { clinicId: second, sampleItems: [{ productId: product, quantity: 2, purpose: "personal_use" }], presentedProducts: [{ productId: product, reaction: "interested" }] });
    expect(v.status).toBe(201);
    await db.query("UPDATE clinics SET daftra_client_id=$2 WHERE id=$1", [second, 990000 + Math.floor(Math.random() * 9999)]);
    const { teamSamples, doctorStages } = await import("@/lib/doctor-stages");
    const { riyadhToday } = await import("@/lib/riyadh-day"); const { addDays } = await import("@/lib/plan-week-core");
    // only the second clinic is linked to Daftra: the sample is judged there, not left out with the main clinic
    expect((await teamSamples(addDays(riyadhToday(), -10), riyadhToday(), riyadhToday())).products.find(p => p.id === product)).toMatchObject({ units: 2, attempts: 1 });
    expect((await doctorStages(docs[0], riyadhToday(), null)).linked).toBe(true);
  });
  it("the rep corrects the clinic of his visit", async () => {
    asRep();
    const { PATCH } = await import("@/app/api/visits/[id]/route"); const { GET } = await import("@/app/api/visits/route");
    const patch = async (clinicId: unknown) => (await PATCH(new Request("http://x", { method: "PATCH", body: JSON.stringify({ clinicId }) }), { params: Promise.resolve({ id: visits[0] }) })).status;
    expect(await patch(second)).toBe(200); expect(await at(visits[0])).toBe(second);
    const row = (await (await GET(new Request(`http://x/?doctorId=${docs[0]}`))).json()).visits.find((x: { id: string }) => x.id === visits[0]);
    expect([row.clinic_name, row.city, row.doctor_clinics.length]).toEqual([`${tag} عيادة 2`, "الخبر", 2]);
    expect(await patch(main)).toBe(200); expect(await at(visits[0])).toBeNull();
    expect(await patch(crypto.randomUUID())).toBe(400); expect(await patch("x")).toBe(400);
  });
  it("merging one doctor recorded twice keeps both clinics and where each visit was", async () => {
    asRep(); const v = await visit(docs[2], 6);
    const { mergeDoctors, mergeClinics } = await import("@/lib/merge");
    await mergeDoctors(docs[1], docs[2], owner);
    expect(await at(v.id!)).toBe(far);
    expect(await one<string[]>("SELECT array_agg(clinic_id::text ORDER BY is_main DESC) x FROM doctor_clinic_links WHERE doctor_id=$1", [docs[1]])).toEqual([second, far]);
    // the two clinics turn out to be one: the link folds into the main clinic and the visit with it
    await db.query("UPDATE clinics SET daftra_client_id=NULL WHERE id=$1", [second]);
    await mergeClinics(second, far, owner);
    expect(await at(v.id!)).toBeNull();
    expect(await one<number>("SELECT count(*)::int x FROM doctor_clinic_links WHERE doctor_id=$1", [docs[1]])).toBe(1);
    expect(await one<number>("SELECT count(*)::int x FROM visits WHERE clinic_id=$1", [far])).toBe(0);
  });
});
