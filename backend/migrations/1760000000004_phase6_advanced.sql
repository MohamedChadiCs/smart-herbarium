-- Up Migration
-- Human decisions about possible duplicate specimens. Nothing is ever merged or deleted automatically.
CREATE TABLE duplicate_reviews (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  specimen_a_id uuid NOT NULL REFERENCES specimens(id) ON DELETE RESTRICT,
  specimen_b_id uuid NOT NULL REFERENCES specimens(id) ON DELETE RESTRICT,
  decision      text NOT NULL CHECK (decision IN ('not_duplicate','confirmed_duplicate')),
  note          text,
  reviewed_by   uuid REFERENCES users(id) ON DELETE SET NULL,
  reviewed_at   timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT duplicate_pair_ordered CHECK (specimen_a_id < specimen_b_id),
  UNIQUE (specimen_a_id, specimen_b_id)
);
CREATE INDEX duplicate_reviews_b_idx ON duplicate_reviews(specimen_b_id);

CREATE TABLE saved_searches (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id   uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name       text NOT NULL,
  query      jsonb NOT NULL,
  shared     boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX saved_searches_owner_name_uidx ON saved_searches(owner_id, lower(name));
CREATE TRIGGER saved_searches_updated BEFORE UPDATE ON saved_searches FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- Down Migration
DROP TABLE IF EXISTS saved_searches, duplicate_reviews CASCADE;
