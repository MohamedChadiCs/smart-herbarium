-- Up Migration
-- 1. Digitisation workflow on specimens + immutable transition log
ALTER TABLE specimens
  ADD COLUMN digitisation_status text NOT NULL DEFAULT 'not_digitised'
    CHECK (digitisation_status IN (
      'not_digitised',
      'pending_digitisation',
      'photographing',
      'metadata_verification',
      'digitised',
      'published'
    )),
  ADD COLUMN digitisation_submitted_by uuid REFERENCES users(id) ON DELETE SET NULL,
  ADD COLUMN digitisation_submitted_at timestamptz,
  ADD COLUMN digitisation_verified_by uuid REFERENCES users(id) ON DELETE SET NULL,
  ADD COLUMN digitisation_verified_at timestamptz,
  ADD COLUMN digitisation_published_by uuid REFERENCES users(id) ON DELETE SET NULL,
  ADD COLUMN digitisation_published_at timestamptz,
  ADD COLUMN digitisation_notes text;

CREATE INDEX specimens_digitisation_idx
  ON specimens(herbarium_id, digitisation_status)
  WHERE record_status = 'active';

CREATE TABLE specimen_digitisation_history (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  specimen_id uuid NOT NULL REFERENCES specimens(id) ON DELETE RESTRICT,
  from_stage  text NOT NULL,
  to_stage    text NOT NULL,
  note        text,
  changed_by  uuid REFERENCES users(id) ON DELETE SET NULL,
  changed_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX specimen_digitisation_history_spec_idx
  ON specimen_digitisation_history(specimen_id, changed_at DESC);

CREATE OR REPLACE FUNCTION specimen_digitisation_history_immutable() RETURNS trigger AS $$
BEGIN RAISE EXCEPTION 'specimen_digitisation_history is append-only'; END; $$ LANGUAGE plpgsql;
CREATE TRIGGER specimen_digitisation_history_no_update BEFORE UPDATE OR DELETE ON specimen_digitisation_history
  FOR EACH ROW EXECUTE FUNCTION specimen_digitisation_history_immutable();

-- 2. Environmental monitoring thresholds, readings & alerts
ALTER TABLE storage_units
  ADD COLUMN target_temp_min numeric(5,2),
  ADD COLUMN target_temp_max numeric(5,2),
  ADD COLUMN target_humidity_min numeric(5,2),
  ADD COLUMN target_humidity_max numeric(5,2),
  ADD COLUMN inspection_interval_days integer;

CREATE TABLE environmental_readings (
  id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  herbarium_id        uuid NOT NULL REFERENCES herbaria(id) ON DELETE RESTRICT,
  storage_unit_id     uuid REFERENCES storage_units(id) ON DELETE SET NULL,
  temperature_c       numeric(5,2) NOT NULL CHECK (temperature_c BETWEEN -50 AND 80),
  humidity_pct        numeric(5,2) NOT NULL CHECK (humidity_pct BETWEEN 0 AND 100),
  storage_condition   text NOT NULL CHECK (storage_condition IN ('optimal','acceptable','suboptimal','critical')),
  inspected_on        date NOT NULL DEFAULT current_date,
  next_inspection_due date,
  notes               text,
  recorded_by         uuid REFERENCES users(id) ON DELETE SET NULL,
  created_at          timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX env_readings_herbarium_idx ON environmental_readings(herbarium_id, inspected_on DESC, created_at DESC);
CREATE INDEX env_readings_unit_idx ON environmental_readings(storage_unit_id, inspected_on DESC, created_at DESC);

CREATE TABLE environmental_alerts (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  herbarium_id    uuid NOT NULL REFERENCES herbaria(id) ON DELETE RESTRICT,
  storage_unit_id uuid REFERENCES storage_units(id) ON DELETE SET NULL,
  reading_id      uuid REFERENCES environmental_readings(id) ON DELETE SET NULL,
  alert_type      text NOT NULL CHECK (alert_type IN (
    'temperature_high',
    'temperature_low',
    'humidity_high',
    'humidity_low',
    'storage_condition_risk',
    'inspection_overdue'
  )),
  severity        text NOT NULL CHECK (severity IN ('warning','critical')),
  message         text NOT NULL,
  measured_value  numeric(6,2),
  threshold_range text,
  status          text NOT NULL DEFAULT 'open' CHECK (status IN ('open','acknowledged','resolved')),
  acknowledged_by uuid REFERENCES users(id) ON DELETE SET NULL,
  acknowledged_at timestamptz,
  resolved_by     uuid REFERENCES users(id) ON DELETE SET NULL,
  resolved_at     timestamptz,
  resolution_note text,
  created_at      timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX env_alerts_herbarium_status_idx ON environmental_alerts(herbarium_id, status, created_at DESC);

-- 3. Scientific data quality & validation cache
CREATE TABLE specimen_quality_checks (
  specimen_id   uuid PRIMARY KEY REFERENCES specimens(id) ON DELETE CASCADE,
  herbarium_id  uuid NOT NULL REFERENCES herbaria(id) ON DELETE CASCADE,
  score         integer NOT NULL CHECK (score BETWEEN 0 AND 100),
  grade         text NOT NULL CHECK (grade IN ('excellent','good','fair','poor')),
  error_count   integer NOT NULL DEFAULT 0,
  warning_count integer NOT NULL DEFAULT 0,
  export_ready  boolean NOT NULL DEFAULT false,
  issues        jsonb NOT NULL DEFAULT '[]'::jsonb,
  checked_by    uuid REFERENCES users(id) ON DELETE SET NULL,
  checked_at    timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX specimen_quality_herbarium_idx ON specimen_quality_checks(herbarium_id, export_ready, score);

-- Down Migration
DROP TABLE IF EXISTS specimen_quality_checks, environmental_alerts, environmental_readings, specimen_digitisation_history CASCADE;
DROP FUNCTION IF EXISTS specimen_digitisation_history_immutable();
ALTER TABLE storage_units
  DROP COLUMN IF EXISTS target_temp_min,
  DROP COLUMN IF EXISTS target_temp_max,
  DROP COLUMN IF EXISTS target_humidity_min,
  DROP COLUMN IF EXISTS target_humidity_max,
  DROP COLUMN IF EXISTS inspection_interval_days;
ALTER TABLE specimens
  DROP COLUMN IF EXISTS digitisation_status,
  DROP COLUMN IF EXISTS digitisation_submitted_by,
  DROP COLUMN IF EXISTS digitisation_submitted_at,
  DROP COLUMN IF EXISTS digitisation_verified_by,
  DROP COLUMN IF EXISTS digitisation_verified_at,
  DROP COLUMN IF EXISTS digitisation_published_by,
  DROP COLUMN IF EXISTS digitisation_published_at,
  DROP COLUMN IF EXISTS digitisation_notes;
