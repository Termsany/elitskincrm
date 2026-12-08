-- Each user's devices as they report themselves on app load (lib/push-client.reportDevice, at most once a day per device):
-- the installed app or a browser tab, the platform, and whether notifications are on. The owner reads it on «المناديب»
-- (lib/device-status.setupStatus); the rep home asks for the step left on the device in hand from the browser itself.
CREATE TABLE IF NOT EXISTS user_devices (
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  -- a random id the device keeps in localStorage
  device_id text NOT NULL,
  platform text NOT NULL CHECK (platform IN ('ios','android','desktop')),
  installed boolean NOT NULL,
  push text NOT NULL CHECK (push IN ('on','off','denied','unsupported')),
  user_agent text NOT NULL DEFAULT '',
  first_seen_at timestamptz NOT NULL DEFAULT now(),
  last_seen_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, device_id)
);
