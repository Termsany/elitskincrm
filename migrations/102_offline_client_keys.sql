-- Offline saving on the iPad: an expense or a request saved with no connection is sent later, maybe twice if the
-- first answer was lost. The device's key for it makes the second send return the first one instead of a copy.
ALTER TABLE expenses ADD COLUMN IF NOT EXISTS client_key text;
CREATE UNIQUE INDEX IF NOT EXISTS expenses_client_key ON expenses(rep_id, client_key) WHERE client_key IS NOT NULL;
ALTER TABLE service_requests ADD COLUMN IF NOT EXISTS client_key text;
CREATE UNIQUE INDEX IF NOT EXISTS service_requests_client_key ON service_requests(requester_id, client_key) WHERE client_key IS NOT NULL;
