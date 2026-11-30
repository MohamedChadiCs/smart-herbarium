-- Synthetic data for performance testing ONLY. 40 families, 400 genera, 4000 species, 100k specimens.
\set ON_ERROR_STOP on
BEGIN;
CREATE TEMP TABLE ctx AS SELECT (SELECT id FROM herbaria WHERE code = 'HERB') h,
  (SELECT id FROM users WHERE email = 'botanist@demo.example') bot, (SELECT id FROM users WHERE email = 'director@demo.example') dir;
CREATE TEMP TABLE fam AS SELECT gen_random_uuid() id, g n, 'Fam' || g || 'aceae' name FROM generate_series(1, 40) g;
INSERT INTO taxa (id, rank_id, scientific_name, status, path, family_id) SELECT id, (SELECT id FROM taxonomic_ranks WHERE code = 'family'), name, 'accepted', '/' || id || '/', id FROM fam;
CREATE TEMP TABLE gen AS SELECT gen_random_uuid() id, f.id fid, 'Gen' || f.n || 'x' || g name FROM fam f, generate_series(1, 10) g;
INSERT INTO taxa (id, rank_id, parent_id, scientific_name, status, path, family_id, genus_id) SELECT id, (SELECT id FROM taxonomic_ranks WHERE code = 'genus'), fid, name, 'accepted', '/' || fid || '/' || id || '/', fid, id FROM gen;
CREATE TEMP TABLE sp AS SELECT gen_random_uuid() id, ge.id gid, ge.fid, ge.name || ' sp' || s name, row_number() OVER () rn FROM gen ge, generate_series(1, 10) s;
INSERT INTO taxa (id, rank_id, parent_id, scientific_name, status, path, family_id, genus_id) SELECT id, (SELECT id FROM taxonomic_ranks WHERE code = 'species'), gid, name, 'accepted', '/' || fid || '/' || gid || '/' || id || '/', fid, gid FROM sp;
CREATE TEMP TABLE ev AS SELECT gen_random_uuid() id, gen_random_uuid() sid, n FROM generate_series(1, 100000) n;
INSERT INTO collection_events (id, herbarium_id, event_date, locality, region, habitat, location, coordinate_uncertainty_m)
  SELECT id, (SELECT h FROM ctx), date '2000-01-01' + (random() * 9000)::int, 'Locality ' || n, 'Region ' || (n % 30), 'Steppe',
         ST_SetSRID(ST_MakePoint(-2 + random() * 10, 30 + random() * 7), 4326)::geography, 50 FROM ev;
INSERT INTO specimens (id, herbarium_id, accession_code, collection_event_id, field_number, common_name, physical_condition, visibility, created_at)
  SELECT sid, (SELECT h FROM ctx), 'HER-2026-' || lpad(n::text, 6, '0'), id, 'F-' || n, 'Plant ' || n,
         (ARRAY['excellent','good','good','fair','fair','poor','critical'])[1 + n % 7], CASE WHEN n % 20 = 0 THEN 'public' ELSE 'private' END, now() - (n % 3000) * interval '1 hour' FROM ev;
INSERT INTO specimen_codes (specimen_id, scheme, code_value) SELECT sid, 'qr', substr(translate(md5(random()::text || n::text), '0189', 'ghij'), 1, 16) FROM ev;
INSERT INTO specimen_codes (specimen_id, scheme, code_value) SELECT sid, 'code128', 'HER-2026-' || lpad(n::text, 6, '0') FROM ev;
INSERT INTO identifications (specimen_id, taxon_id, status, is_current, identified_by, identified_on, reviewed_by, reviewed_at)
  SELECT ev.sid, (SELECT id FROM sp WHERE rn = 1 + ev.n % 4000), 'approved', true, (SELECT bot FROM ctx), current_date, (SELECT dir FROM ctx), now() FROM ev WHERE ev.n % 10 < 8;
INSERT INTO identifications (specimen_id, taxon_id, status, is_current, identified_by, identified_on)
  SELECT ev.sid, (SELECT id FROM sp WHERE rn = 1 + ev.n % 4000), 'proposed', false, (SELECT bot FROM ctx), current_date FROM ev WHERE ev.n % 10 = 8;
COMMIT;
ANALYZE;
SELECT (SELECT count(*) FROM specimens) specimens, (SELECT count(*) FROM taxa) taxa, (SELECT count(*) FROM identifications) identifications, (SELECT count(*) FROM specimen_codes) codes;
