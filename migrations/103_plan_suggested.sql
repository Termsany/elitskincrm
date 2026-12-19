-- «اقترح خطة»: visits (and plans) that came from a suggestion, so «تراجع عن الاقتراح» works from any device.
ALTER TABLE plan_items ADD COLUMN IF NOT EXISTS suggested boolean NOT NULL DEFAULT false;
ALTER TABLE plans ADD COLUMN IF NOT EXISTS suggested boolean NOT NULL DEFAULT false;

-- Drafts the old Thursday job filled in by itself (it sent a plan_draft notice for each), still not sent:
-- the plan and the visits it put in at that moment are a suggestion. Visits added afterwards stay the rep's own.
UPDATE plans p SET suggested = true
WHERE p.status::text = 'draft' AND NOT p.suggested
  AND EXISTS (SELECT 1 FROM task_notifications n WHERE n.kind = 'plan_draft' AND n.plan_id = p.id);
UPDATE plan_items pi SET suggested = true
FROM plans p
WHERE p.id = pi.plan_id AND p.suggested AND NOT pi.suggested AND pi.created_at <= p.created_at + interval '2 minutes';
