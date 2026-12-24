-- The result a rep taps on the visit form («مهتم»، «طلب عرض سعر»…) was only turned into a sentence of the notes.
-- It is now kept on the visit, so a result that promises something (interested, quote, samples, trial, follow-up)
-- can require the next step and its date. NULL = a visit saved before this, or with free notes only.
-- Rollback: ALTER TABLE visits DROP COLUMN outcome;
ALTER TABLE visits ADD COLUMN IF NOT EXISTS outcome text
  CHECK (outcome IS NULL OR outcome IN ('interested','quote','samples','trial','followup','price','competitor','no','later','absent'));
