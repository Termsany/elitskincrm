-- A password set by «طلبات نسيان كلمة المرور» is temporary: it must be used within a day. NULL = a normal password.
ALTER TABLE users ADD COLUMN IF NOT EXISTS password_expires_at timestamptz;
