// Synthetic data for a disposable test database: the fixture the integration tests expect (the owner, the sales manager,
// two reps, three products and thirty doctors in three cities). No real person, clinic or figure.
// Refuses any database that is not a local, test-named one (scripts/test-db-guard.mjs). Safe to run twice.
//
//   DATABASE_URL=postgresql://postgres:postgres@localhost:5432/crm_ci node scripts/test-seed.mjs
import bcrypt from "bcryptjs";
import pg from "pg";
import { requireIsolatedDb } from "./test-db-guard.mjs";

const guard = requireIsolatedDb("test-seed");
const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL, max: 1 });
// a test-only sign-in for local runs of the app against this database; never used anywhere real
const password = await bcrypt.hash(process.env.TEST_SEED_PASSWORD || "TestAdmin#2026", 10);

const USERS = [
  ["المدير", "admin@test.local", "admin", "المدير"],
  ["مدير المبيعات", "manager@test.local", "sales_manager", "مدير المبيعات"],
  ["فهد الدوسري", "rep1@test.local", "sales_rep", "مندوب"],
  ["سارة القحطاني", "rep2@test.local", "sales_rep", "مندوبة"],
];
const PRODUCTS = [["منتج تجريبي أ", "rep1@test.local"], ["منتج تجريبي ب", "rep2@test.local"], ["منتج تجريبي ج", null]];
const CITIES = ["الرياض", "جدة", "الدمام"], CLASSES = ["A", "B", "C"];

const c = await pool.connect();
try {
  await c.query("BEGIN");
  for (const [name, email, role, title] of USERS)
    await c.query(`INSERT INTO users(name, email, password_hash, role, job_title) VALUES($1,$2,$3,$4::user_role,$5)
      ON CONFLICT (email) DO UPDATE SET role=EXCLUDED.role, active=true`, [name, email, password, role, title]);
  for (const [i, [name, rep]] of PRODUCTS.entries())
    await c.query(`INSERT INTO products(name, sort_order, rep_id) SELECT $1, $2, (SELECT id FROM users WHERE email=$3)
      WHERE NOT EXISTS (SELECT 1 FROM products WHERE name=$1)`, [name, i, rep]);
  for (let i = 0; i < 30; i++) {
    const n = String(i + 1).padStart(2, "0"), city = CITIES[i % 3];
    await c.query(`INSERT INTO doctors(name, clinic_name, city, specialty, classification, phone)
      SELECT $1, $2, $3, 'جلدية', $4, $5 WHERE NOT EXISTS (SELECT 1 FROM doctors WHERE name=$1)`,
      [`د. تجريبي ${n}`, `عيادة تجريبية ${String(Math.floor(i / 3) + 1).padStart(2, "0")} ${city}`, city, CLASSES[Math.floor(i / 10)], `05000000${n}`]);
  }
  await c.query("COMMIT");
  const n = (await c.query("SELECT (SELECT count(*) FROM users)::int users, (SELECT count(*) FROM products)::int products, (SELECT count(*) FROM doctors)::int doctors")).rows[0];
  console.log(`test-seed: ${guard.database} now has ${n.users} users, ${n.products} products, ${n.doctors} doctors`);
} catch (e) { await c.query("ROLLBACK").catch(() => {}); console.error("test-seed failed:", e.message); process.exitCode = 1; }
finally { c.release(); await pool.end(); }
