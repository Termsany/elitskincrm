import http from "node:http";
import { query } from "@/lib/db";
import { notify } from "@/lib/notifications/notify";
import {
  BACKUP_LABEL, SLOW_MS, backupLate, backupMessage, digestItems, digestMessage, groupHash, routeOf, scrub, type BackupKind, type ErrorGroup,
} from "@/lib/app-health-core";

/**
 * System health for the owner: server errors (instrumentation.ts onRequestError) and slow API answers (watchSlowRequests)
 * grouped in app_errors; backups and deploys reported by the server scripts in ops_runs; the daily watch that sends the
 * owner one errors digest and a stale-backup notice (runSystemWatch); and the «صحة النظام» page (systemHealth).
 */

async function record(kind: "error" | "slow", method: string, route: string, message: string, ms = 0) {
  await query(`INSERT INTO app_errors(hash, kind, route, method, message, total_ms, max_ms) VALUES($1,$2,$3,$4,$5,$6::int,$6::int)
    ON CONFLICT (hash) DO UPDATE SET count=app_errors.count+1, last_seen=now(), message=EXCLUDED.message,
      total_ms=app_errors.total_ms+EXCLUDED.total_ms, max_ms=GREATEST(app_errors.max_ms, EXCLUDED.max_ms)`,
  [groupHash(kind, method, route, message), kind, route, method, message, Math.round(ms)]).catch(e => console.error("app health: could not record", kind, e?.message));
}

/** A server error from a route, a page or a server action. `routePath` is the route file's path (/doctors/[id]) when Next.js knows it. */
export async function captureError(err: unknown, path: string, method: string, routePath?: string) {
  // redirect(), notFound() and the dynamic-rendering signal are control flow, not failures
  const digest = typeof err === "object" && err && "digest" in err ? String(err.digest) : "";
  if (/^(NEXT_|DYNAMIC_SERVER_USAGE)/.test(digest)) return;
  const message = err instanceof Error ? err.message : String(err);
  return record("error", method, routeOf(routePath || path), scrub(message));
}

/** Which part made a slow answer slow, shown beside the route on «صحة النظام»: one group per part, so the list stays short. */
export function slowPart(route: string, part: string, ms: number) { void record("slow", "GET", route, `أبطأ جزء: ${part}`, ms); }

/**
 * Times every API answer once, in the Node.js server (from instrumentation.ts register): a JSON answer slower than SLOW_MS
 * is recorded. Scheduled jobs (bearer-authorized) and streams or files are long by nature and are left out.
 */
export function watchSlowRequests() {
  const proto = http.Server.prototype as http.Server & { esSlowWatch?: true };
  if (proto.esSlowWatch) return;
  proto.esSlowWatch = true;
  const emit = proto.emit;
  proto.emit = function (this: http.Server, event: string | symbol, ...args: unknown[]) {
    if (event === "request") {
      const [req, res] = args as [http.IncomingMessage, http.ServerResponse];
      if (req.url?.startsWith("/api/") && !req.headers.authorization) {
        const t0 = performance.now();
        res.once("finish", () => {
          const ms = performance.now() - t0;
          if (ms >= SLOW_MS && String(res.getHeader("content-type") || "").includes("json")) void record("slow", req.method || "", routeOf(req.url || ""), "", ms);
        });
      }
    }
    return emit.call(this, event, ...args);
  } as typeof proto.emit;
}

type Group = ErrorGroup & { kind: "error" | "slow"; first_seen: string; last_seen: string; max_ms: number; avg_ms: number };
type Run = { kind: string; ok: boolean; detail: string; at: string; hours: number };
const MONITOR_MIGRATION = "101_system_health.sql";

/** The «صحة النظام» page: recent error groups, slow routes, the last backups and the last deploy. */
export async function systemHealth() {
  const [groups, runs, since] = await Promise.all([
    query<Group>(`(SELECT hash, kind, route, method, message, count, reported_count, first_seen::text, last_seen::text, max_ms, (total_ms / count)::int avg_ms
        FROM app_errors WHERE kind='error' ORDER BY last_seen DESC LIMIT 30)
      UNION ALL (SELECT hash, kind, route, method, message, count, reported_count, first_seen::text, last_seen::text, max_ms, (total_ms / count)::int avg_ms
        FROM app_errors WHERE kind='slow' ORDER BY last_seen DESC LIMIT 30)`),
    query<Run>(`SELECT DISTINCT ON (kind, ok) kind, ok, detail, at::text, floor(extract(epoch FROM now() - at) / 3600)::int hours FROM ops_runs ORDER BY kind, ok, at DESC`),
    query<{ at: string }>("SELECT applied_at::text at FROM schema_migrations WHERE name=$1", [MONITOR_MIGRATION]),
  ]);
  const last = (kind: string, ok = true) => runs.rows.find(r => r.kind === kind && r.ok === ok) ?? null;
  const failed = last("deploy", false), deployed = last("deploy");
  return {
    errors: groups.rows.filter(g => g.kind === "error"),
    slow: groups.rows.filter(g => g.kind === "slow"),
    backups: (["backup_daily", "backup_uploads", "backup_predeploy"] as const).map(kind => ({ kind, run: last(kind) })),
    deploy: deployed, deployFailed: failed && (!deployed || failed.at > deployed.at) ? failed : null,
    monitorSince: since.rows[0]?.at ?? null,
  };
}

/**
 * The daily watch (reminder worker, job system_watch): one «أخطاء في البرنامج» digest to the owner when error groups are
 * new or spiked since the last digest (digestItems), and one «النسخة الاحتياطية متأخرة» notice when a daily backup is late.
 */
export async function runSystemWatch(today: string, now = new Date()) {
  const [groups, slow, runs, since] = await Promise.all([
    query<ErrorGroup>("SELECT hash, route, method, message, count, reported_count FROM app_errors WHERE kind='error'"),
    query<{ n: number }>("SELECT count(*)::int n FROM app_errors WHERE kind='slow' AND last_seen > now() - interval '1 day'"),
    query<{ kind: BackupKind; at: Date }>("SELECT kind, max(at) at FROM ops_runs WHERE ok AND kind IN ('backup_daily','backup_uploads') GROUP BY kind"),
    query<{ at: Date }>("SELECT applied_at at FROM schema_migrations WHERE name=$1", [MONITOR_MIGRATION]),
  ]);
  const items = digestItems(groups.rows);
  if (items.length) {
    await notify({ kind: "app_errors", to: { group: "admins" }, message: digestMessage(items, slow.rows[0].n), day: today });
    await query("UPDATE app_errors SET reported_count=count WHERE hash = ANY($1::text[])", [items.map(i => i.hash)]);
  }
  const monitorSince = since.rows[0]?.at ?? now;
  const late = (Object.keys(BACKUP_LABEL) as BackupKind[]).flatMap(kind => {
    const at = runs.rows.find(r => r.kind === kind)?.at ?? null, hours = backupLate(at, monitorSince, now);
    return hours === null ? [] : [{ kind, hours, never: !at }];
  });
  if (late.length) await notify({ kind: "backup_stale", to: { group: "admins" }, message: backupMessage(late), day: today });
  return { errors: items.length, late_backups: late.map(l => l.kind) };
}
