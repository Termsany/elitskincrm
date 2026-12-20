// Lists every test that did not run, with the reason, from vitest's JSON report.
//   npm run test:ci && node scripts/skipped-tests-report.mjs [--fail-on-skip] [file=test-results.json]
// --fail-on-skip: exit 1 when anything was skipped (CI has a database, so nothing should be).
// Appends the same table to $GITHUB_STEP_SUMMARY when GitHub sets it.
import { appendFileSync, readFileSync } from "node:fs";
import { isolatedDb } from "./test-db-guard.mjs";

const args = process.argv.slice(2);
const file = args.find(a => !a.startsWith("--")) || "test-results.json";
const report = JSON.parse(readFileSync(file, "utf8"));
const db = isolatedDb();

/** Why a test was skipped: the reason the suite put in its title, else what the environment explains, else the file's own choice. */
function reasonOf(test) {
  const tagged = [...test.ancestorTitles, test.title].map(t => /\[skipped: ([^\]]+)\]/.exec(t)?.[1]).find(Boolean);
  if (tagged) return tagged;
  if (test.status === "todo") return "marked todo in the test file";
  if (!db.ok && /postgres|database|\bDB\b/i.test(test.ancestorTitles.join(" "))) return `needs a test database — ${db.reason}`;
  return "skipped by a condition in the test file (it.skip / skipIf)";
}

const rows = [];
let passed = 0, failed = 0;
for (const f of report.testResults) for (const t of f.assertionResults) {
  if (t.status === "passed") passed++;
  else if (t.status === "failed") failed++;
  else rows.push({ file: f.name.replace(/^.*\/tests\//, "tests/"), suite: t.ancestorTitles.join(" › ").replace(/ \[skipped: [^\]]+\]/, ""), test: t.title, reason: reasonOf(t) });
}

const head = `Tests: ${passed} passed, ${failed} failed, ${rows.length} skipped (database: ${db.ok ? `test database "${db.database}"` : `none — ${db.reason}`})`;
const byReason = new Map();
for (const r of rows) byReason.set(r.reason, [...(byReason.get(r.reason) || []), r]);
const lines = [head];
for (const [reason, list] of byReason) {
  lines.push("", `Skipped — ${reason} (${list.length}):`);
  const bySuite = new Map();
  for (const r of list) bySuite.set(`${r.file} › ${r.suite}`, (bySuite.get(`${r.file} › ${r.suite}`) || 0) + 1);
  for (const [suite, n] of bySuite) lines.push(`  ${String(n).padStart(3)}  ${suite}`);
}
if (!rows.length) lines.push("Nothing was skipped.");
console.log(lines.join("\n"));

if (process.env.GITHUB_STEP_SUMMARY) {
  const md = [`### ${head}`, "", ...(rows.length ? ["| File | Suite | Skipped | Reason |", "|---|---|---|---|",
    ...[...byReason].flatMap(([reason, list]) => {
      const bySuite = new Map();
      for (const r of list) { const k = `${r.file}|${r.suite}`; bySuite.set(k, (bySuite.get(k) || 0) + 1); }
      return [...bySuite].map(([k, n]) => `| ${k.split("|")[0]} | ${k.split("|")[1]} | ${n} | ${reason} |`);
    })] : ["Nothing was skipped."])];
  appendFileSync(process.env.GITHUB_STEP_SUMMARY, md.join("\n") + "\n");
}
if (args.includes("--fail-on-skip") && rows.length) { console.error(`\n${rows.length} test(s) were skipped; with a test database every test must run.`); process.exit(1); }
