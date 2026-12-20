import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

// scripts/deploy-target.sh decides which commit the server deploys. Exercised in a throwaway repository:
// origin/main has A → B → C; the "server" is a clone of it.
const lib = resolve("scripts/deploy-target.sh");
const env = { ...process.env, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_SYSTEM: "/dev/null", GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@test.local", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@test.local" };
let root = "", server = "";
const sha: Record<"A" | "B" | "C" | "side", string> = { A: "", B: "", C: "", side: "" };
const git = (cwd: string, ...args: string[]) => execFileSync("git", args, { cwd, env, encoding: "utf8" }).trim();
/** Runs a snippet with the functions loaded, inside the server clone; returns stdout and the exit code. */
const sh = (script: string, extra: Record<string, string> = {}) => {
  try { return { out: execFileSync("bash", ["-c", `set -uo pipefail; . "${lib}"; ${script}`], { cwd: server, env: { ...env, ...extra }, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim(), code: 0 }; }
  catch (e) { const x = e as { status: number; stdout: string }; return { out: String(x.stdout || "").trim(), code: x.status }; }
};

beforeAll(() => {
  root = mkdtempSync(join(tmpdir(), "deploy-target-"));
  const origin = join(root, "origin"); server = join(root, "server");
  git(root, "init", "-q", "-b", "main", origin);
  const commit = (name: string) => { writeFileSync(join(origin, "file.txt"), name); git(origin, "add", "-A"); git(origin, "commit", "-q", "-m", name); return git(origin, "rev-parse", "HEAD"); };
  sha.A = commit("A");
  git(root, "clone", "-q", origin, server);
  sha.B = commit("B"); sha.C = commit("C");
  git(origin, "checkout", "-q", "-b", "side", sha.A); sha.side = commit("side"); git(origin, "checkout", "-q", "main");
  git(server, "fetch", "-q", "origin"); // the server knows origin/main = C and the side branch, and still sits on A
});
afterAll(() => { if (root) rmSync(root, { recursive: true, force: true }); });

describe("the commit the server deploys is the one that was checked", () => {
  it("main moved to C while the job for B waited: B is deployed, not C", () => {
    expect(sh(`deploy_target ${sha.B}`)).toEqual({ out: sha.B, code: 0 });
    expect(git(server, "rev-parse", "origin/main")).toBe(sha.C);
  });
  it("with the SSH key pinned to the script, the SHA is read from SSH_ORIGINAL_COMMAND", () => {
    expect(sh("requested_sha", { SSH_ORIGINAL_COMMAND: `/opt/elite-crm/scripts/auto-deploy.sh ${sha.B}` })).toEqual({ out: sha.B, code: 0 });
    expect(sh("requested_sha", { SSH_ORIGINAL_COMMAND: "/opt/elite-crm/scripts/auto-deploy.sh" })).toEqual({ out: "", code: 0 });
    expect(sh(`requested_sha ${sha.C}`, { SSH_ORIGINAL_COMMAND: `x ${sha.B}` }).out).toBe(sha.C); // an explicit argument wins
  });
  it("anything that is not a full lowercase 40-hex SHA is refused, shell tricks included", () => {
    for (const bad of ["main", sha.B.slice(0, 12), sha.B.toUpperCase(), `${sha.B};id`, "$(id)", `${sha.B}0`])
      expect(sh('requested_sha "$BAD"', { BAD: bad }), bad).toEqual({ out: "", code: 2 });
    expect(sh("requested_sha", { SSH_ORIGINAL_COMMAND: "/opt/elite-crm/scripts/auto-deploy.sh ;reboot" }).code).toBe(2);
  });
  it("a commit that is not on origin/main (a branch commit, an unknown SHA) is refused", () => {
    expect(sh(`deploy_target ${sha.side}`).code).toBe(3);
    expect(sh(`deploy_target ${"0".repeat(40)}`).code).toBe(3);
  });
  it("a manual run with no SHA falls back to origin/main's head", () => {
    expect(sh('deploy_target ""')).toEqual({ out: sha.C, code: 0 });
  });
  it("an older job arriving after a newer deploy is a no-op; a newer one is not", () => {
    expect(sh(`already_deployed ${sha.B} ${sha.C}`).code).toBe(0); // C is running and contains B
    expect(sh(`already_deployed ${sha.B} ${sha.B}`).code).toBe(0);
    expect(sh(`already_deployed ${sha.C} ${sha.B}`).code).not.toBe(0);
    expect(sh(`already_deployed ${sha.B} none`).code).not.toBe(0);
    expect(sh(`already_deployed ${sha.B} ${"0".repeat(40)}`).code).not.toBe(0); // an unknown recorded SHA never blocks a deploy
  });
  it("checking the target out leaves the tree at exactly that commit", () => {
    git(server, "checkout", "-q", "--detach", sh(`deploy_target ${sha.B}`).out);
    expect(git(server, "rev-parse", "HEAD")).toBe(sha.B);
    expect(readFileSync(join(server, "file.txt"), "utf8")).toBe("B");
  });
});

describe("auto-deploy.sh and the workflow use it", () => {
  const script = readFileSync("scripts/auto-deploy.sh", "utf8"), workflow = readFileSync(".github/workflows/deploy.yml", "utf8");
  it("the script deploys the resolved target and no longer merges origin/main's head", () => {
    expect(script).toContain('requested_sha "${1:-}"');
    expect(script).toContain('deploy_target "$requested"');
    expect(script).toContain('git checkout --quiet --detach "$remote_head"');
    expect(script).not.toContain("git merge --ff-only origin/main");
    expect(() => execFileSync("bash", ["-n", "scripts/auto-deploy.sh"])).not.toThrow();
  });
  it("the deploy job passes the SHA its checks ran on", () => {
    expect(workflow).toContain("CHECKED_SHA: ${{ github.sha }}");
    expect(workflow).toContain("auto-deploy.sh ${CHECKED_SHA}");
  });
});
