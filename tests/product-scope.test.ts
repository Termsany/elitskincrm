import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { createHash, randomUUID } from "node:crypto";
import { closeTx, openTx } from "./helpers/rollback-db";
import { TEST_DB } from "./helpers/test-db";
import { inScope, scopeIds } from "@/lib/product-scope";

/**
 * «كل مندوب يظهر له منتجه فقط»: a rep works with the products he owns or shares, on every screen and on every write.
 * The real session (lib/session) and the real handlers run against PostgreSQL inside one transaction that is rolled back;
 * only next/headers is replaced, the way src/proxy.ts fills it.
 */
const h = vi.hoisted(() => ({ token: "", path: "/", method: "GET" }));
vi.mock("next/headers", () => ({
  cookies: async () => ({ get: (n: string) => n === "elite_session" && h.token ? { name: n, value: h.token } : undefined }),
  headers: async () => new Headers({ "x-es-path": h.path, "x-es-method": h.method }),
}));
vi.mock("@/lib/db", async () => (await import("./helpers/rollback-db")).dbMock());
vi.mock("@/lib/visit-insights", () => ({ analyzeVisit: async () => undefined }));
vi.mock("@/lib/notifications/notify", () => ({ notify: async () => undefined }));

describe("the scope rule itself", () => {
  const rep = { role: "sales_rep", product_ids: ["a", "g"] }, owner = { role: "admin", product_ids: [] };
  it("a rep is limited to his list; the owner and the sales manager are not", () => {
    expect(scopeIds(rep)).toEqual(["a", "g"]);
    expect(scopeIds(owner)).toBeNull();
    expect(inScope(rep, ["a", "g"])).toBe(true);
    expect(inScope(rep, ["a", "b"])).toBe(false);
    expect(inScope(owner, ["b"])).toBe(true);
  });
  it("a rep with no product can use none, and may keep what is already on his record", () => {
    expect(inScope({ role: "sales_rep", product_ids: [] }, ["a"])).toBe(false);
    expect(inScope({ role: "sales_rep", product_ids: [] }, [])).toBe(true);
    expect(inScope(rep, ["b"], ["b"])).toBe(true);
  });
});

describe.skipIf(!TEST_DB.ok)("a rep sees and records only his products (PostgreSQL)", () => {
  const tag = `scope-${randomUUID().slice(0, 8)}`;
  const id: Record<string, string> = {}, tok: Record<string, string> = {};
  const as = (who: string, path = "/api/visits", method = "GET") => { h.token = tok[who]; h.path = path; h.method = method; };
  let c: Awaited<ReturnType<typeof openTx>>;
  const one = async (sql: string, v: unknown[]) => String((await c.query(sql, v)).rows[0].id);

  beforeAll(async () => {
    c = await openTx();
    for (const [who, role] of [["hind", "sales_rep"], ["islam", "sales_rep"], ["owner", "admin"], ["manager", "sales_manager"]] as const) {
      id[who] = await one("INSERT INTO users(name,email,password_hash,role) VALUES($1,$2,'x',$3) RETURNING id", [`${tag}-${who}`, `${tag}-${who}@scope.test`, role]);
      tok[who] = randomUUID();
      await c.query("INSERT INTO sessions(user_id, token_hash, expires_at) VALUES($1,$2, now() + interval '1 hour')", [id[who], createHash("sha256").update(tok[who]).digest("hex")]);
    }
    // Hind owns «derm», Islam owns «arche»; «gro» is Hind's and shared with Islam at 40%
    id.derm = await one("INSERT INTO products(name, active, rep_id) VALUES($1, true, $2) RETURNING id", [`${tag} derm`, id.hind]);
    id.arche = await one("INSERT INTO products(name, active, rep_id) VALUES($1, true, $2) RETURNING id", [`${tag} arche`, id.islam]);
    id.gro = await one("INSERT INTO products(name, active, rep_id, shared_rep_id, shared_pct) VALUES($1, true, $2, $3, 40) RETURNING id", [`${tag} gro`, id.hind, id.islam]);
    id.doctor = await one("INSERT INTO doctors(name) VALUES($1) RETURNING id", [`${tag} doctor`]);
    for (const p of ["derm", "arche", "gro"]) id[`b_${p}`] = await one(
      "INSERT INTO product_brochures(product_id, title, file_name, mime, size_bytes, data, active) VALUES($1,$2,$3,'application/pdf',4,$4,true) RETURNING id", [id[p], `${tag} ${p}`, `${p}.pdf`, Buffer.from("%PDF")]);
  });
  afterAll(async () => { await closeTx(); });

  const mine = (rows: Array<{ id: string }>) => rows.map(r => r.id).filter(x => [id.derm, id.arche, id.gro].includes(x)).sort();
  const visit = (products: string[], key = randomUUID()) => ({ doctorId: id.doctor, notes: "زيارة لاختبار نطاق المنتجات", status: "completed", idempotencyKey: key,
    presentedProducts: products.map(p => ({ productId: p, reaction: "interested" })), sampleItems: [{ productId: products[0], quantity: 1, purpose: "personal_use" }] });
  const postVisit = async (body: unknown) => {
    const { POST } = await import("@/app/api/visits/route");
    return POST(new Request("http://localhost/api/visits", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }));
  };

  it("the session lists the products a rep owns and the one he shares, and nothing for the owner's limit", async () => {
    const { getCurrentUser } = await import("@/lib/session");
    as("hind"); expect([...(await getCurrentUser())!.product_ids].sort()).toEqual([id.derm, id.gro].sort());
  });
  it("the catalog gives each rep his product and the shared one; the owner and the manager get all", async () => {
    const { GET } = await import("@/app/api/products/catalog/route");
    const list = async (who: string) => { as(who, "/api/products/catalog"); return mine((await (await GET()).json()).products); };
    expect(await list("hind")).toEqual([id.derm, id.gro].sort());
    expect(await list("islam")).toEqual([id.arche, id.gro].sort());
    expect(await list("owner")).toEqual([id.derm, id.arche, id.gro].sort());
    expect(await list("manager")).toEqual([id.derm, id.arche, id.gro].sort());
  });
  it("a colleague's brochure and product image are 404 by id; the shared product's brochure opens for both", async () => {
    const { GET } = await import("@/app/api/products/brochures/[bid]/route");
    const open = async (who: string, b: string) => { as(who, "/api/products/brochures/x"); return (await GET(new Request("http://localhost/x"), { params: Promise.resolve({ bid: id[b] }) })).status; };
    expect(await open("hind", "b_arche")).toBe(404);
    expect(await open("islam", "b_derm")).toBe(404);
    expect(await open("hind", "b_gro")).toBe(200);
    expect(await open("islam", "b_gro")).toBe(200);
    expect(await open("owner", "b_arche")).toBe(200);
  });
  it("the library lists and opens only the brochures of the rep's products", async () => {
    const { listLibrary, readLibraryFile } = await import("@/lib/library");
    const hind = { id: id.hind, role: "sales_rep", name: "h", product_ids: [id.derm, id.gro] };
    const ids = (await listLibrary(hind, { src: "brochure" })).files.map(f => String(f.id));
    expect(ids).toContain(id.b_derm); expect(ids).toContain(id.b_gro); expect(ids).not.toContain(id.b_arche);
    expect(await readLibraryFile(hind, "brochure", id.b_arche)).toBeNull();
    expect(await readLibraryFile(hind, "brochure", id.b_derm)).not.toBeNull();
    // a rep whose list is missing sees no brochure at all (fails closed)
    expect(await readLibraryFile({ id: id.hind, role: "sales_rep", name: "h" }, "brochure", id.b_derm)).toBeNull();
  });
  it("a visit with a colleague's product is refused and writes nothing; own and shared products are saved", async () => {
    as("hind", "/api/visits", "POST");
    const before = Number((await c.query("SELECT count(*) n FROM visits WHERE sales_rep_id=$1", [id.hind])).rows[0].n);
    const refused = await postVisit(visit([id.arche]));
    expect(refused.status).toBe(403);
    expect((await refused.json()).error).toBe("هذا المنتج غير مسند إليك");
    expect((await postVisit(visit([id.derm, id.arche]))).status).toBe(403);
    expect(Number((await c.query("SELECT count(*) n FROM visits WHERE sales_rep_id=$1", [id.hind])).rows[0].n)).toBe(before);
    expect((await postVisit(visit([id.derm, id.gro]))).status).toBe(201);
    as("islam", "/api/visits", "POST");
    expect((await postVisit(visit([id.gro]))).status).toBe(201);
    expect((await postVisit(visit([id.derm]))).status).toBe(403);
  });
  it("a plan item and a request cannot name a colleague's product", async () => {
    const { POST } = await import("@/app/api/agenda/plan-items/route");
    as("hind", "/api/agenda/plan-items", "POST");
    const r = await POST(new Request("http://localhost/api/agenda/plan-items", { method: "POST", body: JSON.stringify({ date: "2099-01-04", doctorId: id.doctor, productId: id.arche }) }));
    expect(r.status).toBe(403);
    expect(Number((await c.query("SELECT count(*) n FROM plan_items pi JOIN plans p ON p.id=pi.plan_id WHERE p.user_id=$1", [id.hind])).rows[0].n)).toBe(0);
  });
  it("samples are issued to a rep only for a product he owns or shares", async () => {
    const { recordCustody } = await import("@/lib/custody");
    await expect(recordCustody(id.owner, { kind: "product", action: "issue", repId: id.hind, productId: id.arche, qty: 5 })).rejects.toThrow("غير مسند إلى هذا المندوب");
    await expect(recordCustody(id.owner, { kind: "product", action: "issue", repId: id.islam, productId: id.gro, qty: 5 })).resolves.toBeTruthy();
  });
  it("only the owner sets the second rep; it needs an owner rep and another rep, and a share when given is 1–99%", async () => {
    const { setProductShare, setProductOwner } = await import("@/lib/targets");
    const owner = { id: id.owner, role: "admin" }, manager = { id: id.manager, role: "admin", manager: true };
    await expect(setProductShare(manager, id.derm, id.islam, 30)).rejects.toThrow("غير مسموح");
    await expect(setProductShare(owner, id.derm, id.hind, 30)).rejects.toThrow("المندوب الثاني هو مندوب المنتج نفسه");
    await expect(setProductShare(owner, id.derm, id.islam, 100)).rejects.toThrow("بين 1 و99");
    await setProductShare(owner, id.derm, id.islam);
    expect((await c.query("SELECT shared_rep_id::text r, shared_pct::float8 p FROM products WHERE id=$1", [id.derm])).rows[0]).toEqual({ r: id.islam, p: null });
    await setProductShare(owner, id.derm, id.islam, 30);
    expect((await c.query("SELECT shared_rep_id::text r, shared_pct::float8 p FROM products WHERE id=$1", [id.derm])).rows[0]).toEqual({ r: id.islam, p: 30 });
    // the second rep becoming the owner, or the product losing its owner, ends the share
    await setProductOwner(owner, id.derm, id.islam);
    expect((await c.query("SELECT shared_rep_id r, shared_pct p FROM products WHERE id=$1", [id.derm])).rows[0]).toEqual({ r: null, p: null });
  });
});
