-- Up Migration
-- Substring search on accession codes (the list search now looks up each field through its own index).
CREATE INDEX specimens_accession_trgm ON specimens USING gin (accession_code gin_trgm_ops);
-- Current-identification lookups by specimen (list, map, analytics all join through this).
CREATE INDEX ident_current_specimen_idx ON identifications(specimen_id) WHERE is_current;
-- Down Migration
DROP INDEX IF EXISTS ident_current_specimen_idx;
DROP INDEX IF EXISTS specimens_accession_trgm;
