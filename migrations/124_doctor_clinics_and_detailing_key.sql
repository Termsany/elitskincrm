-- A doctor who works in more than one clinic. doctors.clinic_id stays his main clinic; the others are listed here.
-- A removed link is kept with removed_at: a visit saved offline before the removal must still find its clinic.
CREATE TABLE doctor_clinics (
  doctor_id uuid NOT NULL REFERENCES doctors(id) ON DELETE CASCADE,
  clinic_id uuid NOT NULL REFERENCES clinics(id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid REFERENCES users(id) ON DELETE SET NULL,
  removed_at timestamptz,
  PRIMARY KEY (doctor_id, clinic_id)
);
CREATE INDEX doctor_clinics_clinic_idx ON doctor_clinics(clinic_id) WHERE removed_at IS NULL;

-- Every clinic of every doctor, the main one included: one row per doctor and clinic.
CREATE VIEW doctor_clinic_links AS
  SELECT d.id AS doctor_id, d.clinic_id, true AS is_main FROM doctors d WHERE d.clinic_id IS NOT NULL
  UNION ALL
  SELECT x.doctor_id, x.clinic_id, false FROM doctor_clinics x JOIN doctors d ON d.id = x.doctor_id
  WHERE x.removed_at IS NULL AND x.clinic_id IS DISTINCT FROM d.clinic_id;

-- Where the visit took place, only when it was not the doctor's main clinic. NULL = the main clinic, so every
-- visit recorded before this change reads exactly as it did.
ALTER TABLE visits ADD COLUMN clinic_id uuid REFERENCES clinics(id) ON DELETE SET NULL;
CREATE INDEX visits_clinic_idx ON visits(clinic_id) WHERE clinic_id IS NOT NULL;

-- A presentation shown with no connection is sent later, maybe twice: the device's key makes the second send a no-op.
ALTER TABLE detailing_sessions ADD COLUMN client_key text;
CREATE UNIQUE INDEX detailing_sessions_client_key ON detailing_sessions(rep_id, client_key) WHERE client_key IS NOT NULL;
