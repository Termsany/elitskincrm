import { query } from "@/lib/db";

/**
 * When the Daftra figures were last read in full, for the line under every sales screen («أرقام دفترة حتى …»), and the
 * run log behind it (daftra_sync_runs). A run that is still marked running after 30 minutes was cut off (deploy,
 * restart) and is shown as such, never as running.
 */
export type SyncRun = {
  id: string; started_at: string; finished_at: string | null; status: "running" | "ok" | "partial" | "failed" | "cut";
  invoices: number; updated: number; failed: number; returns_failed: number; prune_skipped: boolean; products: number;
  mirror_invoices: number | null; mirror_net: number | null; message: string;
};
export type Snapshot = { at: string | null; partial: boolean; failedSince: boolean; stale: boolean };

const STALE_HOURS = 6;

/** Pure rule, exported for tests: the last run that finished (ok or partial) dates the figures. */
export function snapshotOf(runs: Array<Pick<SyncRun, "finished_at" | "status">>, fallback: string | null, now = new Date()): Snapshot {
  const good = runs.find(r => r.finished_at && (r.status === "ok" || r.status === "partial"));
  const at = good?.finished_at ?? fallback;
  const failedSince = !!runs.length && runs[0].status === "failed" && runs[0] !== good;
  return { at, partial: good?.status === "partial", failedSince, stale: !at || now.getTime() - new Date(at).getTime() > STALE_HOURS * 3600_000 };
}

export async function syncRuns(limit = 30): Promise<SyncRun[]> {
  const r = await query<SyncRun>(`SELECT id::text id, started_at, finished_at,
      CASE WHEN status='running' AND started_at < now() - interval '30 minutes' THEN 'cut' ELSE status END status,
      invoices, updated, failed, returns_failed, prune_skipped, products, mirror_invoices, mirror_net::float8 mirror_net, message
    FROM daftra_sync_runs ORDER BY started_at DESC LIMIT $1`, [limit]);
  return r.rows;
}

/** The date of the figures. Before the first logged run it falls back to daftra_sync.last_ok_at. Never throws. */
export async function salesSnapshot(): Promise<Snapshot> {
  try {
    const [runs, last] = await Promise.all([
      syncRuns(10).catch(() => [] as SyncRun[]),
      query<{ at: string | null }>("SELECT last_ok_at at FROM daftra_sync WHERE id=1").then(r => r.rows[0]?.at ?? null, () => null),
    ]);
    return snapshotOf(runs, last ? new Date(last).toISOString() : null);
  } catch { return { at: null, partial: false, failedSince: false, stale: true }; }
}
