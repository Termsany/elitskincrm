-- «فرص البيع»: what a clinic is expected to order, kept apart from what Daftra has invoiced.
--   opportunities            one product, quantity and net unit price for a clinic, with its rep, stage, expected date
--                            and next step. The stage a person sets is one of: qualify, quote, negotiate, confirmed, lost.
--                            «مفوتر جزئيًا» and «مكتمل» are never typed: they follow from the invoice lines matched to it.
--   opportunity_invoice_lines the quantity of a Daftra invoice line that answers an opportunity. A line's quantity
--                            cannot be given out twice and an opportunity cannot be filled past its quantity (checked
--                            in lib/opportunities under a row lock). No FK to Daftra's tables: the sync replaces them.
--   opportunity_events        every stage change (with the order reference or the reason of a loss) and every change
--                            of the expected date (with the old date and the reason).
--   opportunity_probabilities the chance of closing per stage in three scenarios; each change is a new dated version.
-- Rollback: DROP TABLE opportunity_invoice_lines, opportunity_events, opportunities, opportunity_probabilities;
CREATE TABLE IF NOT EXISTS opportunities (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  clinic_id uuid NOT NULL REFERENCES clinics(id) ON DELETE RESTRICT,
  doctor_id uuid REFERENCES doctors(id) ON DELETE SET NULL,
  rep_id uuid NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  product_id uuid NOT NULL REFERENCES products(id) ON DELETE RESTRICT,
  quantity numeric(12,3) NOT NULL CHECK (quantity > 0),
  unit_price numeric(12,2) NOT NULL CHECK (unit_price > 0),
  stage text NOT NULL DEFAULT 'qualify' CHECK (stage IN ('qualify', 'quote', 'negotiate', 'confirmed', 'lost')),
  expected_date date NOT NULL,
  next_step text NOT NULL DEFAULT '',
  order_ref text NOT NULL DEFAULT '',
  lost_reason text NOT NULL DEFAULT '',
  created_by uuid REFERENCES users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK (stage <> 'confirmed' OR btrim(order_ref) <> ''),
  CHECK (stage <> 'lost' OR btrim(lost_reason) <> '')
);
CREATE INDEX IF NOT EXISTS opportunities_rep_idx ON opportunities(rep_id, expected_date);
CREATE INDEX IF NOT EXISTS opportunities_clinic_idx ON opportunities(clinic_id);

CREATE TABLE IF NOT EXISTS opportunity_invoice_lines (
  opportunity_id uuid NOT NULL REFERENCES opportunities(id) ON DELETE CASCADE,
  invoice_id bigint NOT NULL,
  line integer NOT NULL,
  quantity numeric(12,3) NOT NULL CHECK (quantity > 0),
  linked_by uuid REFERENCES users(id) ON DELETE SET NULL,
  linked_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (opportunity_id, invoice_id, line)
);
CREATE INDEX IF NOT EXISTS opportunity_invoice_lines_line_idx ON opportunity_invoice_lines(invoice_id, line);

CREATE TABLE IF NOT EXISTS opportunity_events (
  id bigserial PRIMARY KEY,
  opportunity_id uuid NOT NULL REFERENCES opportunities(id) ON DELETE CASCADE,
  kind text NOT NULL CHECK (kind IN ('create', 'stage', 'date', 'edit', 'match', 'unmatch')),
  detail jsonb NOT NULL DEFAULT '{}'::jsonb,
  actor_id uuid REFERENCES users(id) ON DELETE SET NULL,
  at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS opportunity_events_opp_idx ON opportunity_events(opportunity_id, id);

CREATE TABLE IF NOT EXISTS opportunity_probabilities (
  id bigserial PRIMARY KEY,
  probs jsonb NOT NULL,
  set_by uuid REFERENCES users(id) ON DELETE SET NULL,
  set_at timestamptz NOT NULL DEFAULT now()
);
-- the owner's starting values (24 Dec 2026) as the base scenario, with a careful and a hopeful one around them
INSERT INTO opportunity_probabilities(probs)
SELECT '{"qualify":{"low":5,"base":10,"high":20},"quote":{"low":20,"base":30,"high":45},"negotiate":{"low":45,"base":60,"high":75},"confirmed":{"low":70,"base":80,"high":90}}'::jsonb
WHERE NOT EXISTS (SELECT 1 FROM opportunity_probabilities);
