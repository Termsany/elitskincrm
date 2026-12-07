-- The competitor catalog as the owner described it (December 2026): what competes with Arche, Dermomine and Gro.
-- Idempotent: existing companies/products are kept as they are; a link is added only when one of our products carries that name.

INSERT INTO competitor_companies(name) VALUES ('Integra LifeSciences') ON CONFLICT (lower(btrim(name))) DO NOTHING;
INSERT INTO competitor_products(company_id, name, norm_name) SELECT id, 'ACell MatriStem', 'acell matristem' FROM competitor_companies WHERE lower(btrim(name)) = lower('Integra LifeSciences') ON CONFLICT (norm_name) DO NOTHING;
INSERT INTO competitor_product_targets(competitor_product_id, product_id) SELECT c.id, p.id FROM competitor_products c JOIN products p ON p.name ~* '\m(arche|dermomine)\M' WHERE c.norm_name = 'acell matristem' ON CONFLICT DO NOTHING;

INSERT INTO competitor_companies(name) VALUES ('Isto Biologics') ON CONFLICT (lower(btrim(name))) DO NOTHING;
INSERT INTO competitor_products(company_id, name, norm_name) SELECT id, 'Magellan', 'magellan' FROM competitor_companies WHERE lower(btrim(name)) = lower('Isto Biologics') ON CONFLICT (norm_name) DO NOTHING;
INSERT INTO competitor_product_targets(competitor_product_id, product_id) SELECT c.id, p.id FROM competitor_products c JOIN products p ON p.name ~* '\m(arche)\M' WHERE c.norm_name = 'magellan' ON CONFLICT DO NOTHING;

INSERT INTO competitor_companies(name) VALUES ('Human Brain Wave') ON CONFLICT (lower(btrim(name))) DO NOTHING;
INSERT INTO competitor_products(company_id, name, norm_name) SELECT id, 'Regenera Activa', 'regenera activa' FROM competitor_companies WHERE lower(btrim(name)) = lower('Human Brain Wave') ON CONFLICT (norm_name) DO NOTHING;
INSERT INTO competitor_product_targets(competitor_product_id, product_id) SELECT c.id, p.id FROM competitor_products c JOIN products p ON p.name ~* '\m(dermomine|arche)\M' WHERE c.norm_name = 'regenera activa' ON CONFLICT DO NOTHING;

INSERT INTO competitor_companies(name) VALUES ('FotoFinder Systems') ON CONFLICT (lower(btrim(name))) DO NOTHING;
INSERT INTO competitor_products(company_id, name, norm_name) SELECT id, 'TrichoScale DX', 'trichoscale dx' FROM competitor_companies WHERE lower(btrim(name)) = lower('FotoFinder Systems') ON CONFLICT (norm_name) DO NOTHING;
INSERT INTO competitor_product_targets(competitor_product_id, product_id) SELECT c.id, p.id FROM competitor_products c JOIN products p ON p.name ~* '\m(gro)\M' WHERE c.norm_name = 'trichoscale dx' ON CONFLICT DO NOTHING;
INSERT INTO competitor_products(company_id, name, norm_name) SELECT id, 'Trichoscopy GO', 'trichoscopy go' FROM competitor_companies WHERE lower(btrim(name)) = lower('FotoFinder Systems') ON CONFLICT (norm_name) DO NOTHING;
INSERT INTO competitor_product_targets(competitor_product_id, product_id) SELECT c.id, p.id FROM competitor_products c JOIN products p ON p.name ~* '\m(gro)\M' WHERE c.norm_name = 'trichoscopy go' ON CONFLICT DO NOTHING;

INSERT INTO competitor_companies(name) VALUES ('Mastelli') ON CONFLICT (lower(btrim(name))) DO NOTHING;
INSERT INTO competitor_products(company_id, name, norm_name) SELECT id, 'Plinest Hair', 'plinest hair' FROM competitor_companies WHERE lower(btrim(name)) = lower('Mastelli') ON CONFLICT (norm_name) DO NOTHING;
INSERT INTO competitor_product_targets(competitor_product_id, product_id) SELECT c.id, p.id FROM competitor_products c JOIN products p ON p.name ~* '\m(arche)\M' WHERE c.norm_name = 'plinest hair' ON CONFLICT DO NOTHING;

INSERT INTO competitor_companies(name) VALUES ('PharmaResearch') ON CONFLICT (lower(btrim(name))) DO NOTHING;
INSERT INTO competitor_products(company_id, name, norm_name) SELECT id, 'Rejuran', 'rejuran' FROM competitor_companies WHERE lower(btrim(name)) = lower('PharmaResearch') ON CONFLICT (norm_name) DO NOTHING;
INSERT INTO competitor_product_targets(competitor_product_id, product_id) SELECT c.id, p.id FROM competitor_products c JOIN products p ON p.name ~* '\m(arche)\M' WHERE c.norm_name = 'rejuran' ON CONFLICT DO NOTHING;

INSERT INTO competitor_companies(name) VALUES ('Caregen') ON CONFLICT (lower(btrim(name))) DO NOTHING;
INSERT INTO competitor_products(company_id, name, norm_name) SELECT id, 'Dermaheal HL', 'dermaheal hl' FROM competitor_companies WHERE lower(btrim(name)) = lower('Caregen') ON CONFLICT (norm_name) DO NOTHING;
INSERT INTO competitor_product_targets(competitor_product_id, product_id) SELECT c.id, p.id FROM competitor_products c JOIN products p ON p.name ~* '\m(arche)\M' WHERE c.norm_name = 'dermaheal hl' ON CONFLICT DO NOTHING;

INSERT INTO competitor_companies(name) VALUES ('ExoCoBio') ON CONFLICT (lower(btrim(name))) DO NOTHING;
INSERT INTO competitor_products(company_id, name, norm_name) SELECT id, 'ASCE+ HRLV', 'asce hrlv' FROM competitor_companies WHERE lower(btrim(name)) = lower('ExoCoBio') ON CONFLICT (norm_name) DO NOTHING;
INSERT INTO competitor_product_targets(competitor_product_id, product_id) SELECT c.id, p.id FROM competitor_products c JOIN products p ON p.name ~* '\m(arche)\M' WHERE c.norm_name = 'asce hrlv' ON CONFLICT DO NOTHING;

INSERT INTO competitor_companies(name) VALUES ('شركات متعددة') ON CONFLICT (lower(btrim(name))) DO NOTHING;
INSERT INTO competitor_products(company_id, name, norm_name) SELECT id, 'البلازما الغنية بالصفائح PRP', 'البلازما الغنيه بالصفائح prp' FROM competitor_companies WHERE lower(btrim(name)) = lower('شركات متعددة') ON CONFLICT (norm_name) DO NOTHING;
INSERT INTO competitor_product_targets(competitor_product_id, product_id) SELECT c.id, p.id FROM competitor_products c JOIN products p ON p.name ~* '\m(arche)\M' WHERE c.norm_name = 'البلازما الغنيه بالصفائح prp' ON CONFLICT DO NOTHING;
INSERT INTO competitor_products(company_id, name, norm_name) SELECT id, 'الإكسوزومات', 'الاكسوزومات' FROM competitor_companies WHERE lower(btrim(name)) = lower('شركات متعددة') ON CONFLICT (norm_name) DO NOTHING;
INSERT INTO competitor_product_targets(competitor_product_id, product_id) SELECT c.id, p.id FROM competitor_products c JOIN products p ON p.name ~* '\m(arche)\M' WHERE c.norm_name = 'الاكسوزومات' ON CONFLICT DO NOTHING;
INSERT INTO competitor_products(company_id, name, norm_name) SELECT id, 'البولي نيوكليوتيد PDRN', 'البولي نيوكليوتيد pdrn' FROM competitor_companies WHERE lower(btrim(name)) = lower('شركات متعددة') ON CONFLICT (norm_name) DO NOTHING;
INSERT INTO competitor_product_targets(competitor_product_id, product_id) SELECT c.id, p.id FROM competitor_products c JOIN products p ON p.name ~* '\m(arche)\M' WHERE c.norm_name = 'البولي نيوكليوتيد pdrn' ON CONFLICT DO NOTHING;
INSERT INTO competitor_products(company_id, name, norm_name) SELECT id, 'ميزوثيرابي الشعر', 'ميزوثيرابي الشعر' FROM competitor_companies WHERE lower(btrim(name)) = lower('شركات متعددة') ON CONFLICT (norm_name) DO NOTHING;
INSERT INTO competitor_product_targets(competitor_product_id, product_id) SELECT c.id, p.id FROM competitor_products c JOIN products p ON p.name ~* '\m(arche)\M' WHERE c.norm_name = 'ميزوثيرابي الشعر' ON CONFLICT DO NOTHING;
