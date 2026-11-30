-- Up Migration
CREATE TABLE taxonomic_ranks (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  code       text NOT NULL UNIQUE,
  name       text NOT NULL,
  rank_order integer NOT NULL UNIQUE
);
INSERT INTO taxonomic_ranks (code, name, rank_order) VALUES
  ('kingdom','Kingdom',1),('division','Division',2),('class','Class',3),('order','Order',4),
  ('family','Family',5),('genus','Genus',6),('species','Species',7),('subspecies','Subspecies',8),('variety','Variety',9);

CREATE TABLE taxa (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  rank_id           uuid NOT NULL REFERENCES taxonomic_ranks(id) ON DELETE RESTRICT,
  parent_id         uuid REFERENCES taxa(id) ON DELETE RESTRICT,
  scientific_name   text NOT NULL,
  authorship        text,
  status            text NOT NULL DEFAULT 'accepted' CHECK (status IN ('accepted','synonym')),
  accepted_taxon_id uuid REFERENCES taxa(id) ON DELETE RESTRICT,
  path              text NOT NULL,
  family_id         uuid REFERENCES taxa(id) ON DELETE RESTRICT,
  genus_id          uuid REFERENCES taxa(id) ON DELETE RESTRICT,
  reference_citation text,
  external_refs     jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_by        uuid REFERENCES users(id) ON DELETE SET NULL,
  created_at        timestamptz NOT NULL DEFAULT now(),
  updated_at        timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT taxa_synonym_has_accepted CHECK ((status = 'synonym') = (accepted_taxon_id IS NOT NULL)),
  CONSTRAINT taxa_not_own_synonym CHECK (accepted_taxon_id IS NULL OR accepted_taxon_id <> id)
);
CREATE UNIQUE INDEX taxa_unique_name ON taxa (rank_id, coalesce(parent_id, '00000000-0000-0000-0000-000000000000'::uuid), lower(scientific_name), coalesce(authorship, ''));
CREATE INDEX taxa_parent_idx ON taxa(parent_id);
CREATE INDEX taxa_family_idx ON taxa(family_id);
CREATE INDEX taxa_genus_idx ON taxa(genus_id);
CREATE INDEX taxa_name_trgm ON taxa USING gin (scientific_name gin_trgm_ops);
CREATE INDEX taxa_path_idx ON taxa (path text_pattern_ops);

CREATE TABLE taxon_synonyms (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  taxon_id   uuid NOT NULL REFERENCES taxa(id) ON DELETE RESTRICT,
  name       text NOT NULL,
  type       text NOT NULL CHECK (type IN ('synonym','common','alternative')),
  language   text,
  source     text,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX taxon_synonyms_unique ON taxon_synonyms (taxon_id, lower(name), type);

CREATE TABLE collectors (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  full_name  text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX collectors_name_uidx ON collectors (lower(full_name));

CREATE TABLE collection_events (
  id                      uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  herbarium_id            uuid NOT NULL REFERENCES herbaria(id) ON DELETE RESTRICT,
  event_date              date,
  locality                text,
  region                  text,
  habitat                 text,
  altitude_m              numeric(7,1) CHECK (altitude_m BETWEEN -500 AND 9000),
  location                geography(Point, 4326),
  coordinate_uncertainty_m integer CHECK (coordinate_uncertainty_m >= 0),
  environmental_notes     text,
  created_by              uuid REFERENCES users(id) ON DELETE SET NULL,
  created_at              timestamptz NOT NULL DEFAULT now(),
  updated_at              timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX collection_events_location_gix ON collection_events USING gist (location);
CREATE INDEX collection_events_date_idx ON collection_events (event_date);
CREATE INDEX collection_events_region_trgm ON collection_events USING gin (region gin_trgm_ops);
CREATE INDEX collection_events_locality_trgm ON collection_events USING gin (locality gin_trgm_ops);

CREATE TABLE collection_event_collectors (
  event_id     uuid NOT NULL REFERENCES collection_events(id) ON DELETE CASCADE,
  collector_id uuid NOT NULL REFERENCES collectors(id) ON DELETE RESTRICT,
  position     integer NOT NULL DEFAULT 0,
  PRIMARY KEY (event_id, collector_id)
);

-- Accession codes are globally unique, so the sequence is keyed by (prefix, year), not by herbarium:
-- two herbaria that share a prefix share one sequence. The row lock serialises creators until commit.
CREATE TABLE accession_counters (
  prefix     text NOT NULL,
  year       integer NOT NULL,
  last_value integer NOT NULL,
  PRIMARY KEY (prefix, year)
);

CREATE TABLE specimens (
  id                   uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  herbarium_id         uuid NOT NULL REFERENCES herbaria(id) ON DELETE RESTRICT,
  accession_code       text NOT NULL UNIQUE,
  collection_event_id  uuid REFERENCES collection_events(id) ON DELETE RESTRICT,
  field_number         text,
  common_name          text,
  description          text,
  morphology           jsonb NOT NULL DEFAULT '{}'::jsonb,
  preservation_method  text,
  preservation_date    date,
  physical_condition   text CHECK (physical_condition IN ('excellent','good','fair','poor','critical')),
  damage_observations  text,
  conservation_notes   text,
  last_inspection_date date,
  visibility           text NOT NULL DEFAULT 'private' CHECK (visibility IN ('private','institutional','public')),
  restricted_coordinates boolean NOT NULL DEFAULT false,
  record_status        text NOT NULL DEFAULT 'active' CHECK (record_status IN ('active','archived')),
  archived_at          timestamptz,
  archived_by          uuid REFERENCES users(id) ON DELETE SET NULL,
  archive_reason       text,
  availability         text NOT NULL DEFAULT 'in_collection' CHECK (availability IN ('in_collection','on_loan','missing')),
  owner_id             uuid REFERENCES users(id) ON DELETE SET NULL,
  version              integer NOT NULL DEFAULT 1,
  created_at           timestamptz NOT NULL DEFAULT now(),
  updated_at           timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT specimens_archive_consistent CHECK ((record_status = 'archived') = (archived_at IS NOT NULL))
);
CREATE INDEX specimens_herbarium_idx ON specimens(herbarium_id);
CREATE INDEX specimens_status_idx ON specimens(record_status);
CREATE INDEX specimens_visibility_idx ON specimens(visibility);
CREATE INDEX specimens_event_idx ON specimens(collection_event_id);
CREATE INDEX specimens_common_trgm ON specimens USING gin (common_name gin_trgm_ops);
CREATE INDEX specimens_field_trgm ON specimens USING gin (field_number gin_trgm_ops);
CREATE TRIGGER specimens_updated BEFORE UPDATE ON specimens FOR EACH ROW EXECUTE FUNCTION set_updated_at();
CREATE TRIGGER collection_events_updated BEFORE UPDATE ON collection_events FOR EACH ROW EXECUTE FUNCTION set_updated_at();
CREATE TRIGGER taxa_updated BEFORE UPDATE ON taxa FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE TABLE identifications (
  id                         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  specimen_id                uuid NOT NULL REFERENCES specimens(id) ON DELETE RESTRICT,
  taxon_id                   uuid NOT NULL REFERENCES taxa(id) ON DELETE RESTRICT,
  status                     text NOT NULL DEFAULT 'proposed' CHECK (status IN ('proposed','approved','rejected','superseded')),
  is_current                 boolean NOT NULL DEFAULT false,
  identified_by              uuid NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  identified_on              date NOT NULL DEFAULT current_date,
  evidence                   text,
  reference_citation         text,
  comments                   text,
  reviewed_by                uuid REFERENCES users(id) ON DELETE RESTRICT,
  reviewed_at                timestamptz,
  review_comment             text,
  previous_identification_id uuid REFERENCES identifications(id) ON DELETE RESTRICT,
  created_at                 timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT ident_current_only_approved CHECK (NOT is_current OR status = 'approved'),
  CONSTRAINT ident_review_fields CHECK (status = 'proposed' OR reviewed_by IS NOT NULL),
  CONSTRAINT ident_no_self_review CHECK (reviewed_by IS NULL OR reviewed_by <> identified_by)
);
CREATE UNIQUE INDEX ident_one_current ON identifications(specimen_id) WHERE is_current;
CREATE INDEX ident_specimen_idx ON identifications(specimen_id, created_at DESC);
CREATE INDEX ident_taxon_idx ON identifications(taxon_id);
CREATE INDEX ident_pending_idx ON identifications(status) WHERE status = 'proposed';

CREATE OR REPLACE FUNCTION identifications_guard() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN RAISE EXCEPTION 'identifications are append-only'; END IF;
  IF NEW.specimen_id IS DISTINCT FROM OLD.specimen_id OR NEW.taxon_id IS DISTINCT FROM OLD.taxon_id
     OR NEW.identified_by IS DISTINCT FROM OLD.identified_by OR NEW.identified_on IS DISTINCT FROM OLD.identified_on
     OR NEW.evidence IS DISTINCT FROM OLD.evidence OR NEW.reference_citation IS DISTINCT FROM OLD.reference_citation
     OR NEW.comments IS DISTINCT FROM OLD.comments THEN
    RAISE EXCEPTION 'identification content is immutable';
  END IF;
  IF NOT (OLD.status = NEW.status
          OR (OLD.status = 'proposed' AND NEW.status IN ('approved','rejected'))
          OR (OLD.status = 'approved' AND NEW.status = 'superseded')) THEN
    RAISE EXCEPTION 'invalid identification status transition % -> %', OLD.status, NEW.status;
  END IF;
  RETURN NEW;
END; $$ LANGUAGE plpgsql;
CREATE TRIGGER identifications_guard_trg BEFORE UPDATE OR DELETE ON identifications
  FOR EACH ROW EXECUTE FUNCTION identifications_guard();

CREATE TABLE specimen_codes (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  specimen_id uuid NOT NULL REFERENCES specimens(id) ON DELETE RESTRICT,
  scheme      text NOT NULL CHECK (scheme IN ('qr','code128')),
  code_value  text NOT NULL,
  status      text NOT NULL DEFAULT 'active' CHECK (status IN ('active','revoked')),
  issued_by   uuid REFERENCES users(id) ON DELETE SET NULL,
  issued_at   timestamptz NOT NULL DEFAULT now(),
  revoked_at  timestamptz,
  UNIQUE (scheme, code_value)
);
CREATE UNIQUE INDEX specimen_codes_one_active ON specimen_codes(specimen_id, scheme) WHERE status = 'active';
CREATE INDEX specimen_codes_specimen_idx ON specimen_codes(specimen_id);

CREATE TABLE specimen_scan_events (
  id          bigserial PRIMARY KEY,
  specimen_id uuid NOT NULL REFERENCES specimens(id) ON DELETE RESTRICT,
  code_id     uuid REFERENCES specimen_codes(id) ON DELETE SET NULL,
  user_id     uuid REFERENCES users(id) ON DELETE SET NULL,
  scanned_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX scan_events_specimen_idx ON specimen_scan_events(specimen_id, scanned_at DESC);

CREATE TABLE files (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  storage_key   text NOT NULL UNIQUE,
  original_name text NOT NULL,
  mime_type     text NOT NULL,
  size_bytes    bigint NOT NULL CHECK (size_bytes > 0),
  sha256        text NOT NULL,
  uploaded_by   uuid REFERENCES users(id) ON DELETE SET NULL,
  created_at    timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE specimen_files (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  specimen_id uuid NOT NULL REFERENCES specimens(id) ON DELETE RESTRICT,
  file_id     uuid NOT NULL UNIQUE REFERENCES files(id) ON DELETE RESTRICT,
  role        text NOT NULL CHECK (role IN ('main_photo','additional_photo','attachment')),
  category    text,
  caption     text,
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX specimen_files_one_main ON specimen_files(specimen_id) WHERE role = 'main_photo';
CREATE INDEX specimen_files_specimen_idx ON specimen_files(specimen_id);

-- Down Migration
DROP TABLE IF EXISTS specimen_files, files, specimen_scan_events, specimen_codes, identifications, specimens,
  accession_counters, collection_event_collectors, collection_events, collectors, taxon_synonyms, taxa, taxonomic_ranks CASCADE;
DROP FUNCTION IF EXISTS identifications_guard();
