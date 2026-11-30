-- Up Migration
CREATE TABLE storage_unit_types (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  herbarium_id uuid NOT NULL REFERENCES herbaria(id) ON DELETE RESTRICT,
  name         text NOT NULL,
  level_order  integer NOT NULL CHECK (level_order > 0),
  UNIQUE (herbarium_id, level_order)
);
CREATE UNIQUE INDEX storage_unit_types_name_uidx ON storage_unit_types (herbarium_id, lower(name));

CREATE TABLE storage_units (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  herbarium_id uuid NOT NULL REFERENCES herbaria(id) ON DELETE RESTRICT,
  type_id      uuid NOT NULL REFERENCES storage_unit_types(id) ON DELETE RESTRICT,
  parent_id    uuid REFERENCES storage_units(id) ON DELETE RESTRICT,
  code         text NOT NULL,
  name         text,
  capacity     integer CHECK (capacity IS NULL OR capacity >= 0),
  is_active    boolean NOT NULL DEFAULT true,
  path         text NOT NULL,
  created_at   timestamptz NOT NULL DEFAULT now(),
  updated_at   timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX storage_units_code_uidx ON storage_units (herbarium_id, coalesce(parent_id, '00000000-0000-0000-0000-000000000000'::uuid), lower(code));
CREATE INDEX storage_units_parent_idx ON storage_units(parent_id);
CREATE INDEX storage_units_herbarium_idx ON storage_units(herbarium_id);
CREATE TRIGGER storage_units_updated BEFORE UPDATE ON storage_units FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE TABLE specimen_locations (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  specimen_id     uuid NOT NULL REFERENCES specimens(id) ON DELETE RESTRICT,
  storage_unit_id uuid NOT NULL REFERENCES storage_units(id) ON DELETE RESTRICT,
  started_at      timestamptz NOT NULL DEFAULT now(),
  ended_at        timestamptz,
  assigned_by     uuid REFERENCES users(id) ON DELETE SET NULL,
  CONSTRAINT specimen_locations_period CHECK (ended_at IS NULL OR ended_at >= started_at)
);
-- A specimen has at most ONE current location.
CREATE UNIQUE INDEX specimen_locations_one_current ON specimen_locations(specimen_id) WHERE ended_at IS NULL;
CREATE INDEX specimen_locations_unit_current_idx ON specimen_locations(storage_unit_id) WHERE ended_at IS NULL;
CREATE INDEX specimen_locations_specimen_idx ON specimen_locations(specimen_id, started_at DESC);

CREATE TABLE specimen_movements (
  id           bigserial PRIMARY KEY,
  specimen_id  uuid NOT NULL REFERENCES specimens(id) ON DELETE RESTRICT,
  from_unit_id uuid REFERENCES storage_units(id) ON DELETE RESTRICT,
  to_unit_id   uuid REFERENCES storage_units(id) ON DELETE RESTRICT,
  kind         text NOT NULL CHECK (kind IN ('assignment','transfer','removal','loan_out','loan_return','missing','found')),
  reason       text,
  moved_by     uuid REFERENCES users(id) ON DELETE SET NULL,
  moved_at     timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX specimen_movements_specimen_idx ON specimen_movements(specimen_id, moved_at DESC);

CREATE TABLE loans (
  id                   uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  herbarium_id         uuid NOT NULL REFERENCES herbaria(id) ON DELETE RESTRICT,
  borrower_user_id     uuid NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  borrower_institution text,
  purpose              text NOT NULL,
  status               text NOT NULL DEFAULT 'requested' CHECK (status IN ('requested','approved','rejected','dispatched','returned','cancelled')),
  requested_at         timestamptz NOT NULL DEFAULT now(),
  reviewed_by          uuid REFERENCES users(id) ON DELETE SET NULL,
  reviewed_at          timestamptz,
  review_comment       text,
  dispatched_by        uuid REFERENCES users(id) ON DELETE SET NULL,
  dispatched_at        timestamptz,
  due_on               date,
  returned_at          timestamptz,
  returned_by          uuid REFERENCES users(id) ON DELETE SET NULL,
  notes                text,
  version              integer NOT NULL DEFAULT 1,
  created_at           timestamptz NOT NULL DEFAULT now(),
  updated_at           timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX loans_borrower_idx ON loans(borrower_user_id);
CREATE INDEX loans_status_idx ON loans(herbarium_id, status);
CREATE INDEX loans_due_idx ON loans(due_on) WHERE status = 'dispatched';
CREATE TRIGGER loans_updated BEFORE UPDATE ON loans FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE TABLE loan_items (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  loan_id        uuid NOT NULL REFERENCES loans(id) ON DELETE RESTRICT,
  specimen_id    uuid NOT NULL REFERENCES specimens(id) ON DELETE RESTRICT,
  status         text NOT NULL DEFAULT 'requested' CHECK (status IN ('requested','approved','dispatched','returned','released')),
  -- "active" = the specimen is reserved or out: from approval until return or release.
  active         boolean NOT NULL DEFAULT false,
  origin_unit_id uuid REFERENCES storage_units(id) ON DELETE RESTRICT,
  condition_out  text CHECK (condition_out IN ('excellent','good','fair','poor','critical')),
  condition_in   text CHECK (condition_in IN ('excellent','good','fair','poor','critical')),
  return_notes   text,
  UNIQUE (loan_id, specimen_id)
);
-- A specimen can never be reserved or issued by two loans at once.
CREATE UNIQUE INDEX loan_items_one_active ON loan_items(specimen_id) WHERE active;
CREATE INDEX loan_items_loan_idx ON loan_items(loan_id);

CREATE TABLE conservation_records (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  specimen_id        uuid NOT NULL REFERENCES specimens(id) ON DELETE RESTRICT,
  kind               text NOT NULL CHECK (kind IN ('inspection','intervention','damage_report')),
  condition          text CHECK (condition IN ('excellent','good','fair','poor','critical')),
  damage_category    text,
  description        text,
  recommendations    text,
  performed_by       uuid REFERENCES users(id) ON DELETE SET NULL,
  performed_on       date NOT NULL DEFAULT current_date,
  next_inspection_due date,
  resolved           boolean NOT NULL DEFAULT false,
  resolved_at        timestamptz,
  resolved_by        uuid REFERENCES users(id) ON DELETE SET NULL,
  created_at         timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT conservation_resolved_only_damage CHECK (NOT resolved OR kind = 'damage_report')
);
CREATE INDEX conservation_specimen_idx ON conservation_records(specimen_id, performed_on DESC);
CREATE INDEX conservation_unresolved_idx ON conservation_records(specimen_id) WHERE kind = 'damage_report' AND NOT resolved;

CREATE TABLE notifications (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id     uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  category    text NOT NULL CHECK (category IN ('specimen','identification','loan','conservation','project','system')),
  title       text NOT NULL,
  body        text,
  entity_type text,
  entity_id   text,
  dedupe_key  text,
  read_at     timestamptz,
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX notifications_user_idx ON notifications(user_id, created_at DESC);
CREATE INDEX notifications_unread_idx ON notifications(user_id) WHERE read_at IS NULL;
CREATE UNIQUE INDEX notifications_dedupe_uidx ON notifications(user_id, dedupe_key) WHERE dedupe_key IS NOT NULL;

CREATE TABLE notification_preferences (
  user_id  uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  category text NOT NULL,
  enabled  boolean NOT NULL DEFAULT true,
  PRIMARY KEY (user_id, category)
);

-- Down Migration
DROP TABLE IF EXISTS notification_preferences, notifications, conservation_records, loan_items, loans,
  specimen_movements, specimen_locations, storage_units, storage_unit_types CASCADE;
