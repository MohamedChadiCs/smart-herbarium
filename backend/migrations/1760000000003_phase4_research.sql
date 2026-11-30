-- Up Migration
CREATE TABLE research_projects (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  title             text NOT NULL,
  description       text,
  objectives        text,
  domain            text,
  status            text NOT NULL DEFAULT 'planning' CHECK (status IN ('planning','active','on_hold','completed','archived')),
  visibility        text NOT NULL DEFAULT 'private' CHECK (visibility IN ('private','internal')),
  owner_id          uuid NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  start_date        date,
  expected_end_date date,
  actual_end_date   date,
  archived_from     text,
  version           integer NOT NULL DEFAULT 1,
  created_at        timestamptz NOT NULL DEFAULT now(),
  updated_at        timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT research_projects_dates CHECK (expected_end_date IS NULL OR start_date IS NULL OR expected_end_date >= start_date)
);
CREATE INDEX research_projects_owner_idx ON research_projects(owner_id);
CREATE INDEX research_projects_title_trgm ON research_projects USING gin (title gin_trgm_ops);
CREATE TRIGGER research_projects_updated BEFORE UPDATE ON research_projects FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE TABLE project_members (
  project_id       uuid NOT NULL REFERENCES research_projects(id) ON DELETE CASCADE,
  user_id          uuid NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  project_role     text NOT NULL CHECK (project_role IN ('owner','lead','contributor','viewer')),
  status           text NOT NULL CHECK (status IN ('invited','requested','active','declined','removed')),
  responsibilities text,
  invited_by       uuid REFERENCES users(id) ON DELETE SET NULL,
  message          text,
  created_at       timestamptz NOT NULL DEFAULT now(),
  responded_at     timestamptz,
  PRIMARY KEY (project_id, user_id)
);
CREATE INDEX project_members_user_idx ON project_members(user_id, status);
-- Exactly one owner per project; the owner is always an active member.
CREATE UNIQUE INDEX project_one_owner ON project_members(project_id) WHERE project_role = 'owner';
ALTER TABLE project_members ADD CONSTRAINT owner_is_active CHECK (project_role <> 'owner' OR status = 'active');

CREATE TABLE project_specimens (
  project_id  uuid NOT NULL REFERENCES research_projects(id) ON DELETE CASCADE,
  specimen_id uuid NOT NULL REFERENCES specimens(id) ON DELETE RESTRICT,
  added_by    uuid REFERENCES users(id) ON DELETE SET NULL,
  note        text,
  added_at    timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (project_id, specimen_id)
);
CREATE INDEX project_specimens_specimen_idx ON project_specimens(specimen_id);

CREATE TABLE project_milestones (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id   uuid NOT NULL REFERENCES research_projects(id) ON DELETE CASCADE,
  title        text NOT NULL,
  description  text,
  due_on       date,
  completed_at timestamptz,
  completed_by uuid REFERENCES users(id) ON DELETE SET NULL,
  created_by   uuid REFERENCES users(id) ON DELETE SET NULL,
  created_at   timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX project_milestones_project_idx ON project_milestones(project_id);

CREATE TABLE project_notes (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id uuid NOT NULL REFERENCES research_projects(id) ON DELETE CASCADE,
  author_id  uuid NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  body       text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX project_notes_project_idx ON project_notes(project_id, created_at DESC);

CREATE TABLE project_files (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id uuid NOT NULL REFERENCES research_projects(id) ON DELETE CASCADE,
  file_id    uuid NOT NULL UNIQUE REFERENCES files(id) ON DELETE RESTRICT,
  category   text,
  caption    text,
  access     text NOT NULL DEFAULT 'members' CHECK (access IN ('members','leads')),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX project_files_project_idx ON project_files(project_id);

CREATE TABLE publications (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id uuid NOT NULL REFERENCES research_projects(id) ON DELETE CASCADE,
  title      text NOT NULL,
  authors    text NOT NULL,
  venue      text,
  year       integer NOT NULL,
  doi        text CHECK (doi IS NULL OR doi ~ '^10\.\d{4,9}/\S+$'),
  url        text,
  abstract   text,
  created_by uuid REFERENCES users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX publications_doi_per_project ON publications(project_id, lower(doi)) WHERE doi IS NOT NULL;
CREATE INDEX publications_project_idx ON publications(project_id);
CREATE TRIGGER publications_updated BEFORE UPDATE ON publications FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE TABLE observation_categories (
  id        uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  code      text NOT NULL UNIQUE,
  name      text NOT NULL,
  is_active boolean NOT NULL DEFAULT true
);
INSERT INTO observation_categories (code, name) VALUES
  ('morphological','Morphological'),('ecological','Ecological'),('geographical','Geographical'),
  ('phenological','Phenological'),('conservation','Conservation-related'),('taxonomic','Taxonomic'),('other','Other');

CREATE TABLE observations (
  id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  specimen_id         uuid NOT NULL REFERENCES specimens(id) ON DELETE RESTRICT,
  project_id          uuid REFERENCES research_projects(id) ON DELETE RESTRICT,
  author_id           uuid NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  category_id         uuid NOT NULL REFERENCES observation_categories(id) ON DELETE RESTRICT,
  observed_on         date NOT NULL DEFAULT current_date,
  description         text NOT NULL,
  interpretation      text,
  verification_status text NOT NULL DEFAULT 'unverified' CHECK (verification_status IN ('unverified','verified','rejected','needs_revision')),
  reviewed_by         uuid REFERENCES users(id) ON DELETE SET NULL,
  reviewed_at         timestamptz,
  review_comment      text,
  version             integer NOT NULL DEFAULT 1,
  created_at          timestamptz NOT NULL DEFAULT now(),
  updated_at          timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT observation_no_self_review CHECK (reviewed_by IS NULL OR reviewed_by <> author_id)
);
CREATE INDEX observations_specimen_idx ON observations(specimen_id);
CREATE INDEX observations_project_idx ON observations(project_id);
CREATE INDEX observations_author_idx ON observations(author_id);
CREATE TRIGGER observations_updated BEFORE UPDATE ON observations FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- Every edit keeps the previous version: observation history is append-only.
CREATE TABLE observation_revisions (
  id             bigserial PRIMARY KEY,
  observation_id uuid NOT NULL REFERENCES observations(id) ON DELETE RESTRICT,
  version        integer NOT NULL,
  snapshot       jsonb NOT NULL,
  edited_by      uuid REFERENCES users(id) ON DELETE SET NULL,
  edited_at      timestamptz NOT NULL DEFAULT now(),
  UNIQUE (observation_id, version)
);
CREATE OR REPLACE FUNCTION observation_revisions_immutable() RETURNS trigger AS $$
BEGIN RAISE EXCEPTION 'observation_revisions is append-only'; END; $$ LANGUAGE plpgsql;
CREATE TRIGGER observation_revisions_guard BEFORE UPDATE OR DELETE ON observation_revisions FOR EACH ROW EXECUTE FUNCTION observation_revisions_immutable();

CREATE TABLE observation_files (
  observation_id uuid NOT NULL REFERENCES observations(id) ON DELETE RESTRICT,
  file_id        uuid NOT NULL UNIQUE REFERENCES files(id) ON DELETE RESTRICT,
  caption        text,
  PRIMARY KEY (observation_id, file_id)
);

CREATE TABLE observation_comments (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  observation_id uuid NOT NULL REFERENCES observations(id) ON DELETE RESTRICT,
  author_id      uuid NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  body           text NOT NULL,
  created_at     timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX observation_comments_idx ON observation_comments(observation_id, created_at);

-- Down Migration
DROP TABLE IF EXISTS observation_comments, observation_files, observation_revisions, observations, observation_categories,
  publications, project_files, project_notes, project_milestones, project_specimens, project_members, research_projects CASCADE;
DROP FUNCTION IF EXISTS observation_revisions_immutable();
