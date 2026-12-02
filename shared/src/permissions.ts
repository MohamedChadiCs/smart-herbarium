/**
 * Single source of truth for permissions and the default role matrix.
 * The backend seeds the database from this file and enforces it on every request.
 * The frontend may import it ONLY to decide what to display; it never grants access.
 * "Public Visitor" is not a role: it is the unauthenticated state.
 */
export const PERMISSIONS = [
  'user:read', 'user:create', 'user:update',
  'role:read', 'role:assign',
  'institution:read', 'institution:manage', 'collection:manage',
  'audit:read',
  'setting:read', 'setting:manage',
  'specimen:read', 'specimen:create', 'specimen:update', 'specimen:archive', 'specimen:move', 'specimen:export', 'specimen:publish',
  'digitisation:read', 'digitisation:manage', 'digitisation:verify', 'digitisation:publish',
  'code:manage', 'label:print',
  'taxon:read', 'taxon:manage',
  'identification:propose', 'identification:review',
  'storage:read', 'storage:manage',
  'loan:request', 'loan:read', 'loan:review', 'loan:process',
  'project:read', 'project:create', 'project:manage',
  'observation:create', 'observation:standalone', 'observation:review',
  'file:upload',
  'gis:read', 'analytics:read', 'report:generate', 'dataset:export',
  'conservation:read', 'conservation:manage',
  'environment:read', 'environment:manage',
  'quality:read', 'quality:validate',
] as const;
export type Permission = (typeof PERMISSIONS)[number];

export const ROLE_CODES = ['system_admin', 'director', 'botanist', 'researcher', 'technician', 'student'] as const;
export type RoleCode = (typeof ROLE_CODES)[number];

export const ROLE_LABELS: Record<RoleCode, string> = {
  system_admin: 'System Administrator',
  director: 'Herbarium Director',
  botanist: 'Botanist / Taxonomic Expert',
  researcher: 'Researcher',
  technician: 'Laboratory Technician',
  student: 'Student',
};

/** Default matrix (assumption A-K1: confirm with the institution). Roles are editable data once seeded. */
export const ROLE_PERMISSIONS: Record<RoleCode, readonly Permission[]> = {
  system_admin: [
    'user:read', 'user:create', 'user:update', 'role:read', 'role:assign',
    'institution:read', 'institution:manage', 'audit:read', 'setting:read', 'setting:manage',
    'specimen:read', 'digitisation:read', 'quality:read', 'analytics:read', 'report:generate', 'project:read', 'project:manage',
  ],
  director: [
    'user:read', 'institution:read', 'collection:manage', 'audit:read', 'setting:read',
    'specimen:read', 'specimen:archive', 'specimen:export', 'specimen:publish',
    'digitisation:read', 'digitisation:verify', 'digitisation:publish',
    'taxon:read', 'storage:read', 'loan:read', 'loan:review', 'project:read', 'project:manage',
    'gis:read', 'analytics:read', 'report:generate', 'dataset:export',
    'conservation:read', 'environment:read', 'quality:read', 'quality:validate',
  ],
  botanist: [
    'specimen:read', 'specimen:create', 'specimen:update', 'specimen:export', 'specimen:publish',
    'digitisation:read', 'digitisation:manage', 'digitisation:verify', 'digitisation:publish',
    'taxon:read', 'taxon:manage', 'identification:propose', 'identification:review',
    'project:read', 'project:create', 'observation:create', 'observation:standalone', 'observation:review',
    'file:upload', 'gis:read', 'analytics:read', 'dataset:export',
    'conservation:read', 'environment:read', 'quality:read', 'quality:validate',
  ],
  researcher: [
    'specimen:read', 'digitisation:read', 'taxon:read', 'identification:propose',
    'loan:request', 'loan:read', 'project:read', 'project:create',
    'observation:create', 'observation:standalone', 'file:upload', 'gis:read', 'analytics:read', 'dataset:export',
    'quality:read',
  ],
  technician: [
    'specimen:read', 'specimen:create', 'specimen:update', 'specimen:move',
    'digitisation:read', 'digitisation:manage',
    'code:manage', 'label:print', 'taxon:read', 'identification:propose',
    'storage:read', 'storage:manage', 'loan:read', 'loan:process',
    'conservation:read', 'conservation:manage', 'environment:read', 'environment:manage',
    'quality:read', 'quality:validate',
    'file:upload', 'gis:read',
  ],
  student: [
    'specimen:read', 'digitisation:read', 'taxon:read', 'loan:request', 'loan:read', 'project:read',
    'observation:create', 'gis:read',
  ],
};
