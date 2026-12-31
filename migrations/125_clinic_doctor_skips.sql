-- «أطباء العيادة»: why a rep who visited a clinic did not see one of its other doctors that day. One reason per rep, doctor
-- and day; it is never a visit. Which doctors are owed a reason is worked out from the visits (lib/clinic-doctors), so a
-- visit recorded later simply takes the doctor off the list and the reason is ignored.
CREATE TABLE clinic_doctor_skips (
  rep_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  doctor_id uuid NOT NULL REFERENCES doctors(id) ON DELETE CASCADE,
  day date NOT NULL,
  reason text NOT NULL CHECK (reason IN ('absent','busy','later','recent','not_target','other')),
  note text NOT NULL DEFAULT '' CHECK (length(note) <= 300),
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (rep_id, doctor_id, day)
);
CREATE INDEX clinic_doctor_skips_doctor_idx ON clinic_doctor_skips(doctor_id);
