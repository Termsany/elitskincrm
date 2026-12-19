-- Plans the old Thursday job filled in by itself that were sent before migration 103 marked the drafts:
-- still waiting for approval (or sent back for changes), so the rep can take them back and undo the suggestion.
-- Approved plans are left alone. Nothing is deleted here.
UPDATE plans p SET suggested = true
WHERE p.status::text IN ('pending', 'needs_revision') AND NOT p.suggested
  AND EXISTS (SELECT 1 FROM task_notifications n WHERE n.kind = 'plan_draft' AND n.plan_id = p.id);
UPDATE plan_items pi SET suggested = true
FROM plans p
WHERE p.id = pi.plan_id AND p.suggested AND p.status::text IN ('pending', 'needs_revision')
  AND NOT pi.suggested AND pi.created_at <= p.created_at + interval '2 minutes';
