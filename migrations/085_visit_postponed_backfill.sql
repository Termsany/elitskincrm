-- Visits saved as `planned` were all written by the «تأجلت» outcome of the visit form.
UPDATE visits SET status='postponed' WHERE status='planned';
