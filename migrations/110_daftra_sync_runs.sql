-- One row per Daftra sync run. daftra_sync keeps only the last run (a single row that is overwritten), so nobody could
-- tell when the sales figures were last complete, or that a run had left invoices behind: it was stored as a success.
-- status: ok = everything read; partial = finished, but some invoices or return documents could not be read or the
-- clean-up was skipped (the figures are usable and may lack those documents); failed = stopped with an error.
-- Rollback: DROP TABLE daftra_sync_runs;
CREATE TABLE IF NOT EXISTS daftra_sync_runs (
  id bigserial PRIMARY KEY,
  started_at timestamptz NOT NULL DEFAULT now(),
  finished_at timestamptz,
  status text NOT NULL DEFAULT 'running' CHECK (status IN ('running', 'ok', 'partial', 'failed')),
  invoices integer NOT NULL DEFAULT 0,          -- sales invoices in Daftra's list
  updated integer NOT NULL DEFAULT 0,           -- read again in full (new, changed, still open)
  failed integer NOT NULL DEFAULT 0,            -- invoices whose detail could not be read
  returns_failed integer NOT NULL DEFAULT 0,    -- return documents whose detail could not be read
  prune_skipped boolean NOT NULL DEFAULT false, -- Daftra's list looked cut short, so nothing stored was dropped
  products integer NOT NULL DEFAULT 0,
  mirror_invoices integer,                      -- what the mirror holds when the run ends: invoices and their net,
  mirror_net numeric(16,2),                     -- to compare with Daftra's own totals
  message text NOT NULL DEFAULT ''
);
CREATE INDEX IF NOT EXISTS daftra_sync_runs_started_idx ON daftra_sync_runs(started_at DESC);
