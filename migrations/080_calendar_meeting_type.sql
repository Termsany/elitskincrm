-- The planner offers "اجتماع" (event_type 'meeting'), but the original CHECK only allowed six types, so saving a
-- meeting failed. Allow it.
ALTER TABLE calendar_events DROP CONSTRAINT IF EXISTS calendar_events_event_type_check;
ALTER TABLE calendar_events ADD CONSTRAINT calendar_events_event_type_check
  CHECK (event_type IN ('task','visit','help','training','admin','blocked','meeting'));
