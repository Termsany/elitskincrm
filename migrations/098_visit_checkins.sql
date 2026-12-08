-- Quick check-in at the clinic («تسجيل حضور»): one tap records the time and GPS for a doctor; the rep completes the visit later
-- the same day. No visits row is created here, so visit metrics are untouched until the visit is saved; the visit then takes
-- its time and location from the check-in (lib/visit-checkins.ts). An open check-in never completed stays unlinked.
CREATE TABLE IF NOT EXISTS visit_checkins (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  rep_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  doctor_id uuid NOT NULL REFERENCES doctors(id) ON DELETE CASCADE,
  checked_in_at timestamptz NOT NULL,
  lat double precision,
  lng double precision,
  accuracy_m double precision,
  -- the phone's key for this tap: a retried or offline-queued check-in is recorded once
  client_key text NOT NULL,
  visit_id uuid REFERENCES visits(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (rep_id, client_key)
);
CREATE INDEX IF NOT EXISTS visit_checkins_rep_time ON visit_checkins(rep_id, checked_in_at);
CREATE UNIQUE INDEX IF NOT EXISTS visit_checkins_visit ON visit_checkins(visit_id) WHERE visit_id IS NOT NULL;
