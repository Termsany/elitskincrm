-- «تجهيز الشهر»: what a rep expects to sell of each of his products in a month, written before it starts (lib/month-prep).
-- The value keeps the basis it was typed in, like the targets. New tables only; nothing existing changes.
CREATE TABLE month_outlooks (
  month date NOT NULL CHECK (EXTRACT(day FROM month) = 1),
  rep_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  note text NOT NULL DEFAULT '' CHECK (char_length(note) <= 500),
  first_sent_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (month, rep_id)
);
CREATE TABLE month_outlook_lines (
  month date NOT NULL,
  rep_id uuid NOT NULL,
  product_id uuid NOT NULL REFERENCES products(id) ON DELETE CASCADE,
  basis text NOT NULL CHECK (basis IN ('amount','units')),
  value numeric(14,2) NOT NULL CHECK (value >= 0),
  PRIMARY KEY (month, rep_id, product_id),
  FOREIGN KEY (month, rep_id) REFERENCES month_outlooks(month, rep_id) ON DELETE CASCADE
);
