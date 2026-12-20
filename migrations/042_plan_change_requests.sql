-- Rep edits on approved plans become change requests; allow the rep to withdraw one.
-- The table itself predates the migration files (it was created on the first server by hand), so a fresh database — CI, a
-- restore drill, a new install — had nothing to alter and stopped here. Created only when missing; an existing table is untouched.
-- Columns are the ones the code reads and writes (src/lib/agenda.ts, src/lib/plan-changes.ts).
CREATE TABLE IF NOT EXISTS plan_edit_requests (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  plan_id uuid NOT NULL REFERENCES plans(id) ON DELETE CASCADE,
  requested_by uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  note text NOT NULL DEFAULT '',
  proposed_items jsonb NOT NULL DEFAULT '[]'::jsonb,
  original_items jsonb NOT NULL DEFAULT '[]'::jsonb,
  status text NOT NULL DEFAULT 'pending',
  reviewed_by uuid REFERENCES users(id) ON DELETE SET NULL,
  reviewed_at timestamptz,
  admin_note text,
  created_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE plan_edit_requests DROP CONSTRAINT IF EXISTS plan_edit_requests_status_check;
ALTER TABLE plan_edit_requests ADD CONSTRAINT plan_edit_requests_status_check CHECK (status = ANY (ARRAY['pending','approved','rejected','cancelled']));
CREATE INDEX IF NOT EXISTS plan_edit_requests_pending_idx ON plan_edit_requests(status) WHERE status='pending';
