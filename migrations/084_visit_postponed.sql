-- «تأجلت» (the visit was put off) gets its own status instead of `planned`, so it is never counted or labelled as a visit.
-- The new enum value is committed here; the existing rows move in 085 (a new enum value cannot be used in the transaction that adds it).
ALTER TYPE visit_status ADD VALUE IF NOT EXISTS 'postponed';
