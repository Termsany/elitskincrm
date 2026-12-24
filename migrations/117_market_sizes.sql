-- «حجم السوق»: outside estimates of a market's yearly size, each with its source, the day it was read and what it covers.
-- A share of market is shown only for an estimate the owner marked as covering the same scope as the company's own
-- sales of the linked products (comparable); every other estimate is context, never a denominator.
-- The first rows are the estimates found on 24 Dec 2026 in the publishers' public summaries (full reports not read),
-- in USD converted at the fixed 3.75 SAR. None is marked comparable. Rows are retired (active=false), not deleted.
-- Rollback: DROP TABLE market_sizes;
CREATE TABLE IF NOT EXISTS market_sizes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  category text NOT NULL CHECK (btrim(category) <> ''),
  region text NOT NULL DEFAULT 'السعودية',
  year integer NOT NULL CHECK (year BETWEEN 2015 AND 2100),
  value_sar numeric(16,2) NOT NULL CHECK (value_sar > 0),
  original text NOT NULL DEFAULT '',
  source_name text NOT NULL CHECK (btrim(source_name) <> ''),
  source_url text NOT NULL DEFAULT '',
  read_on date NOT NULL,
  note text NOT NULL DEFAULT '',
  comparable boolean NOT NULL DEFAULT false,
  product_ids uuid[] NOT NULL DEFAULT '{}',
  active boolean NOT NULL DEFAULT true,
  created_by uuid REFERENCES users(id) ON DELETE SET NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (category, region, year, source_name)
);
INSERT INTO market_sizes(category, region, year, value_sar, original, source_name, source_url, read_on, note) VALUES
 ('البلازما الغنية بالصفائح (PRP)', 'السعودية', 2025, 14625000, 'USD 3.9 million', 'Grand View Research', 'https://www.grandviewresearch.com/horizon/outlook/platelet-rich-plasma-prp-market/saudi-arabia', '2026-12-24', 'من الملخص المنشور للتقرير. يشمل كل استخدامات PRP لا التجميل وحده.'),
 ('حقن الفيلر التجميلية', 'السعودية', 2024, 279600000, 'USD 74.56 million', 'Data Bridge Market Research', 'https://www.databridgemarketresearch.com/nucleus/saudi-arabia-aesthetic-injectable-fillers-market', '2026-12-24', 'من الملخص المنشور للتقرير.'),
 ('فيلر حمض الهيالورونيك', 'السعودية', 2024, 375000000, 'USD 100 million', 'Ken Research', 'https://www.kenresearch.com/saudi-arabia-hyaluronic-acid-based-dermal-fillers-market', '2026-12-24', 'من الملخص المنشور. أعلى من تقدير Data Bridge لكل الفيلر، فالتعريفان مختلفان.'),
 ('علاج تساقط الشعر', 'السعودية', 2024, 161325000, 'USD 43.02 million', 'IMARC Group', 'https://www.imarcgroup.com/saudi-arabia-hair-loss-treatment-market', '2026-12-24', 'من الملخص المنشور للتقرير. يشمل الأدوية والعلاجات لا الأجهزة وحدها.'),
 ('زراعة الشعر', 'السعودية', 2025, 327750000, 'USD 87.4 million', 'IMARC Group', 'https://www.imarcgroup.com/saudi-arabia-hair-transplant-market', '2026-12-24', 'من الملخص المنشور للتقرير. قيمة خدمات الزراعة لا مستلزماتها.'),
 ('محفزات البشرة (Skin boosters)', 'الشرق الأوسط', 2024, 230625000, 'USD 61.5 million', 'Grand View Research', 'https://www.grandviewresearch.com/industry-analysis/middle-east-skin-boosters-market-report', '2026-12-24', 'رقم المنطقة كلها. رقم السعودية لسنة حالية غير منشور؛ المنشور توقع 2033 بقيمة USD 158.8 million.')
ON CONFLICT DO NOTHING;
