import type { ColumnType, Generated } from 'kysely';

type Ts = ColumnType<Date, Date | string | undefined, Date | string>;
type Json = ColumnType<unknown, string | undefined, string>;

export interface InstitutionsTable {
  id: Generated<string>; name: string; code: string; settings: Generated<Json>;
  is_active: Generated<boolean>; created_at: Ts; updated_at: Ts;
}
export interface HerbariaTable {
  id: Generated<string>; institution_id: string; name: string; code: string;
  accession_prefix: Generated<string>; settings: Generated<Json>; is_active: Generated<boolean>;
  created_at: Ts; updated_at: Ts;
}
export interface UsersTable {
  id: Generated<string>; email: string; password_hash: string; full_name: string;
  status: 'pending' | 'active' | 'disabled'; failed_login_count: Generated<number>;
  locked_until: Date | null; last_login_at: Date | null; institution_id: string | null;
  version: Generated<number>; created_at: Ts; updated_at: Ts;
}
export interface RolesTable { id: Generated<string>; code: string; name: string; description: string | null; is_system: Generated<boolean>; }
export interface PermissionsTable { id: Generated<string>; code: string; description: string | null; }
export interface RolePermissionsTable { role_id: string; permission_id: string; }
export interface UserRolesTable { user_id: string; role_id: string; assigned_by: string | null; assigned_at: Ts; }
export interface UserHerbariumAccessTable { user_id: string; herbarium_id: string; }
export interface SessionsTable {
  id: Generated<string>; user_id: string; family_id: string; token_hash: string;
  expires_at: Date; revoked_at: Date | null; replaced_by: string | null;
  user_agent: string | null; ip: string | null; created_at: Ts;
}
export interface SystemSettingsTable { key: string; value: Json; updated_by: string | null; updated_at: Ts; }
export interface AuditLogsTable {
  id: Generated<string>; actor_id: string | null; action: string; entity_type: string;
  entity_id: string | null; before: Json | null; after: Json | null; ip: string | null;
  request_id: string | null; created_at: Ts;
}

export interface TaxonomicRanksTable { id: Generated<string>; code: string; name: string; rank_order: number; }
export interface TaxaTable {
  id: string; rank_id: string; parent_id: string | null; scientific_name: string; authorship: string | null;
  status: 'accepted' | 'synonym'; accepted_taxon_id: string | null; path: string; family_id: string | null;
  genus_id: string | null; reference_citation: string | null; external_refs: Generated<Json>;
  created_by: string | null; created_at: Ts; updated_at: Ts;
}
export interface TaxonSynonymsTable { id: Generated<string>; taxon_id: string; name: string; type: 'synonym' | 'common' | 'alternative'; language: string | null; source: string | null; created_at: Ts; }
export interface CollectorsTable { id: Generated<string>; full_name: string; created_at: Ts; }
export interface CollectionEventsTable {
  id: string; herbarium_id: string; event_date: ColumnType<string | null, string | null, string | null>;
  locality: string | null; region: string | null; habitat: string | null; altitude_m: number | null;
  location: ColumnType<unknown, unknown, unknown>; coordinate_uncertainty_m: number | null;
  environmental_notes: string | null; created_by: string | null; created_at: Ts; updated_at: Ts;
}
export interface CollectionEventCollectorsTable { event_id: string; collector_id: string; position: number; }
export interface AccessionCountersTable { prefix: string; year: number; last_value: number; }
type DateStr = ColumnType<string | null, string | null | undefined, string | null>;
export interface SpecimensTable {
  id: string; herbarium_id: string; accession_code: string; collection_event_id: string | null;
  field_number: string | null; common_name: string | null; description: string | null; morphology: Json;
  preservation_method: string | null; preservation_date: DateStr; physical_condition: string | null;
  damage_observations: string | null; conservation_notes: string | null; last_inspection_date: DateStr;
  visibility: Generated<'private' | 'institutional' | 'public'>; restricted_coordinates: Generated<boolean>;
  record_status: Generated<'active' | 'archived'>; archived_at: Date | null; archived_by: string | null; archive_reason: string | null;
  availability: Generated<'in_collection' | 'on_loan' | 'missing'>; owner_id: string | null;
  digitisation_status: Generated<'not_digitised' | 'pending_digitisation' | 'photographing' | 'metadata_verification' | 'digitised' | 'published'>;
  digitisation_submitted_by: string | null; digitisation_submitted_at: Date | null;
  digitisation_verified_by: string | null; digitisation_verified_at: Date | null;
  digitisation_published_by: string | null; digitisation_published_at: Date | null;
  digitisation_notes: string | null;
  version: Generated<number>; created_at: Ts; updated_at: Ts;
}
export interface SpecimenDigitisationHistoryTable {
  id: Generated<string>; specimen_id: string; from_stage: string; to_stage: string;
  note: string | null; changed_by: string | null; changed_at: Ts;
}
export interface IdentificationsTable {
  id: string; specimen_id: string; taxon_id: string; status: Generated<'proposed' | 'approved' | 'rejected' | 'superseded'>;
  is_current: Generated<boolean>; identified_by: string; identified_on: ColumnType<string, string | undefined, never>;
  evidence: string | null; reference_citation: string | null; comments: string | null;
  reviewed_by: string | null; reviewed_at: Date | null; review_comment: string | null;
  previous_identification_id: string | null; created_at: Ts;
}
export interface SpecimenCodesTable {
  id: Generated<string>; specimen_id: string; scheme: 'qr' | 'code128'; code_value: string;
  status: Generated<'active' | 'revoked'>; issued_by: string | null; issued_at: Ts; revoked_at: Date | null;
}
export interface SpecimenScanEventsTable { id: Generated<string>; specimen_id: string; code_id: string | null; user_id: string | null; scanned_at: Ts; }
export interface FilesTable {
  id: string; storage_key: string; original_name: string; mime_type: string; size_bytes: number; sha256: string;
  uploaded_by: string | null; created_at: Ts;
}
export interface SpecimenFilesTable {
  id: Generated<string>; specimen_id: string; file_id: string; role: 'main_photo' | 'additional_photo' | 'attachment';
  category: string | null; caption: string | null; created_at: Ts;
}

export interface StorageUnitTypesTable { id: Generated<string>; herbarium_id: string; name: string; level_order: number; }
export interface StorageUnitsTable {
  id: string; herbarium_id: string; type_id: string; parent_id: string | null; code: string; name: string | null;
  capacity: number | null; is_active: Generated<boolean>; path: string;
  target_temp_min: number | null; target_temp_max: number | null;
  target_humidity_min: number | null; target_humidity_max: number | null;
  inspection_interval_days: number | null;
  created_at: Ts; updated_at: Ts;
}
export interface EnvironmentalReadingsTable {
  id: Generated<string>; herbarium_id: string; storage_unit_id: string | null;
  temperature_c: number; humidity_pct: number;
  storage_condition: 'optimal' | 'acceptable' | 'suboptimal' | 'critical';
  inspected_on: ColumnType<string, string | undefined, string>; next_inspection_due: DateStr;
  notes: string | null; recorded_by: string | null; created_at: Ts;
}
export interface EnvironmentalAlertsTable {
  id: Generated<string>; herbarium_id: string; storage_unit_id: string | null; reading_id: string | null;
  alert_type: 'temperature_high' | 'temperature_low' | 'humidity_high' | 'humidity_low' | 'storage_condition_risk' | 'inspection_overdue';
  severity: 'warning' | 'critical'; message: string; measured_value: number | null; threshold_range: string | null;
  status: Generated<'open' | 'acknowledged' | 'resolved'>;
  acknowledged_by: string | null; acknowledged_at: Date | null;
  resolved_by: string | null; resolved_at: Date | null; resolution_note: string | null;
  created_at: Ts;
}
export interface SpecimenQualityChecksTable {
  specimen_id: string; herbarium_id: string; score: number;
  grade: 'excellent' | 'good' | 'fair' | 'poor';
  error_count: number; warning_count: number; export_ready: boolean;
  issues: Json; checked_by: string | null; checked_at: Ts;
}
export interface SpecimenLocationsTable { id: Generated<string>; specimen_id: string; storage_unit_id: string; started_at: Ts; ended_at: Date | null; assigned_by: string | null; }
export interface SpecimenMovementsTable {
  id: Generated<string>; specimen_id: string; from_unit_id: string | null; to_unit_id: string | null;
  kind: 'assignment' | 'transfer' | 'removal' | 'loan_out' | 'loan_return' | 'missing' | 'found';
  reason: string | null; moved_by: string | null; moved_at: Ts;
}
type Cond = 'excellent' | 'good' | 'fair' | 'poor' | 'critical';
export interface LoansTable {
  id: Generated<string>; herbarium_id: string; borrower_user_id: string; borrower_institution: string | null; purpose: string;
  status: Generated<'requested' | 'approved' | 'rejected' | 'dispatched' | 'returned' | 'cancelled'>;
  requested_at: Ts; reviewed_by: string | null; reviewed_at: Date | null; review_comment: string | null;
  dispatched_by: string | null; dispatched_at: Date | null; due_on: ColumnType<string | null, string | null | undefined, string | null>;
  returned_at: Date | null; returned_by: string | null; notes: string | null; version: Generated<number>; created_at: Ts; updated_at: Ts;
}
export interface LoanItemsTable {
  id: Generated<string>; loan_id: string; specimen_id: string; status: Generated<'requested' | 'approved' | 'dispatched' | 'returned' | 'released'>;
  active: Generated<boolean>; origin_unit_id: string | null; condition_out: Cond | null; condition_in: Cond | null; return_notes: string | null;
}
export interface ConservationRecordsTable {
  id: Generated<string>; specimen_id: string; kind: 'inspection' | 'intervention' | 'damage_report'; condition: Cond | null;
  damage_category: string | null; description: string | null; recommendations: string | null; performed_by: string | null;
  performed_on: ColumnType<string, string | undefined, never>; next_inspection_due: ColumnType<string | null, string | null | undefined, string | null>;
  resolved: Generated<boolean>; resolved_at: Date | null; resolved_by: string | null; created_at: Ts;
}
export interface NotificationsTable {
  id: Generated<string>; user_id: string; category: 'specimen' | 'identification' | 'loan' | 'conservation' | 'project' | 'system';
  title: string; body: string | null; entity_type: string | null; entity_id: string | null; dedupe_key: string | null;
  read_at: Date | null; created_at: Ts;
}
export interface NotificationPreferencesTable { user_id: string; category: string; enabled: boolean; }

export interface ResearchProjectsTable {
  id: Generated<string>; title: string; description: string | null; objectives: string | null; domain: string | null;
  status: Generated<'planning' | 'active' | 'on_hold' | 'completed' | 'archived'>; visibility: Generated<'private' | 'internal'>; owner_id: string;
  start_date: DateStr; expected_end_date: DateStr; actual_end_date: DateStr; archived_from: string | null;
  version: Generated<number>; created_at: Ts; updated_at: Ts;
}
export interface ProjectMembersTable {
  project_id: string; user_id: string; project_role: 'owner' | 'lead' | 'contributor' | 'viewer';
  status: 'invited' | 'requested' | 'active' | 'declined' | 'removed'; responsibilities: string | null; invited_by: string | null;
  message: string | null; created_at: Ts; responded_at: Date | null;
}
export interface ProjectSpecimensTable { project_id: string; specimen_id: string; added_by: string | null; note: string | null; added_at: Ts; }
export interface ProjectMilestonesTable {
  id: Generated<string>; project_id: string; title: string; description: string | null; due_on: DateStr;
  completed_at: Date | null; completed_by: string | null; created_by: string | null; created_at: Ts;
}
export interface ProjectNotesTable { id: Generated<string>; project_id: string; author_id: string; body: string; created_at: Ts; updated_at: Ts; }
export interface ProjectFilesTable { id: Generated<string>; project_id: string; file_id: string; category: string | null; caption: string | null; access: Generated<'members' | 'leads'>; created_at: Ts; }
export interface PublicationsTable {
  id: Generated<string>; project_id: string; title: string; authors: string; venue: string | null; year: number; doi: string | null;
  url: string | null; abstract: string | null; created_by: string | null; created_at: Ts; updated_at: Ts;
}
export interface ObservationCategoriesTable { id: Generated<string>; code: string; name: string; is_active: Generated<boolean>; }
export interface ObservationsTable {
  id: Generated<string>; specimen_id: string; project_id: string | null; author_id: string; category_id: string;
  observed_on: ColumnType<string, string | undefined, string>; description: string; interpretation: string | null;
  verification_status: Generated<'unverified' | 'verified' | 'rejected' | 'needs_revision'>; reviewed_by: string | null; reviewed_at: Date | null;
  review_comment: string | null; version: Generated<number>; created_at: Ts; updated_at: Ts;
}
export interface ObservationRevisionsTable { id: Generated<string>; observation_id: string; version: number; snapshot: Json; edited_by: string | null; edited_at: Ts; }
export interface ObservationFilesTable { observation_id: string; file_id: string; caption: string | null; }
export interface ObservationCommentsTable { id: Generated<string>; observation_id: string; author_id: string; body: string; created_at: Ts; }

export interface DuplicateReviewsTable { id: Generated<string>; specimen_a_id: string; specimen_b_id: string; decision: 'not_duplicate' | 'confirmed_duplicate'; note: string | null; reviewed_by: string | null; reviewed_at: Ts; }
export interface SavedSearchesTable { id: Generated<string>; owner_id: string; name: string; query: Json; shared: Generated<boolean>; created_at: Ts; updated_at: Ts; }

export interface Database {
  duplicate_reviews: DuplicateReviewsTable; saved_searches: SavedSearchesTable;
  specimen_digitisation_history: SpecimenDigitisationHistoryTable;
  environmental_readings: EnvironmentalReadingsTable; environmental_alerts: EnvironmentalAlertsTable;
  specimen_quality_checks: SpecimenQualityChecksTable;
  research_projects: ResearchProjectsTable; project_members: ProjectMembersTable; project_specimens: ProjectSpecimensTable;
  project_milestones: ProjectMilestonesTable; project_notes: ProjectNotesTable; project_files: ProjectFilesTable; publications: PublicationsTable;
  observation_categories: ObservationCategoriesTable; observations: ObservationsTable; observation_revisions: ObservationRevisionsTable;
  observation_files: ObservationFilesTable; observation_comments: ObservationCommentsTable;
  storage_unit_types: StorageUnitTypesTable; storage_units: StorageUnitsTable; specimen_locations: SpecimenLocationsTable;
  specimen_movements: SpecimenMovementsTable; loans: LoansTable; loan_items: LoanItemsTable;
  conservation_records: ConservationRecordsTable; notifications: NotificationsTable; notification_preferences: NotificationPreferencesTable;
  taxonomic_ranks: TaxonomicRanksTable; taxa: TaxaTable; taxon_synonyms: TaxonSynonymsTable;
  collectors: CollectorsTable; collection_events: CollectionEventsTable; collection_event_collectors: CollectionEventCollectorsTable;
  accession_counters: AccessionCountersTable; specimens: SpecimensTable; identifications: IdentificationsTable;
  specimen_codes: SpecimenCodesTable; specimen_scan_events: SpecimenScanEventsTable; files: FilesTable; specimen_files: SpecimenFilesTable;
  institutions: InstitutionsTable; herbaria: HerbariaTable; users: UsersTable;
  roles: RolesTable; permissions: PermissionsTable; role_permissions: RolePermissionsTable;
  user_roles: UserRolesTable; user_herbarium_access: UserHerbariumAccessTable;
  sessions: SessionsTable; system_settings: SystemSettingsTable; audit_logs: AuditLogsTable;
}
