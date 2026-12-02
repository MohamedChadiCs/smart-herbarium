import { z } from 'zod';

const optText = (max: number) => z.string().trim().max(max).transform((v) => (v === '' ? null : v)).nullable().optional();
const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use YYYY-MM-DD')
  .refine((v) => { const d = new Date(`${v}T00:00:00Z`); return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === v; }, 'Invalid date');

// ---- 1. Digitisation workflow ----
export const DIGITISATION_STAGES = [
  'not_digitised',
  'pending_digitisation',
  'photographing',
  'metadata_verification',
  'digitised',
  'published',
] as const;
export type DigitisationStage = (typeof DIGITISATION_STAGES)[number];

export const DIGITISATION_STAGE_LABELS: Record<DigitisationStage, string> = {
  not_digitised: 'Not digitised',
  pending_digitisation: 'Pending digitisation',
  photographing: 'Photographing',
  metadata_verification: 'Metadata verification',
  digitised: 'Digitised',
  published: 'Published',
};

export const digitisationTransitionSchema = z.object({
  targetStage: z.enum(DIGITISATION_STAGES),
  note: optText(1000),
}).strict();

export const digitisationBatchSchema = z.object({
  specimenIds: z.array(z.string().uuid()).min(1).max(100),
  targetStage: z.enum(['pending_digitisation', 'photographing', 'metadata_verification']),
  note: optText(1000),
}).strict();

// ---- 2. Environmental monitoring ----
export const STORAGE_CONDITIONS = ['optimal', 'acceptable', 'suboptimal', 'critical'] as const;
export type StorageConditionStatus = (typeof STORAGE_CONDITIONS)[number];

export const ENVIRONMENT_ALERT_TYPES = [
  'temperature_high',
  'temperature_low',
  'humidity_high',
  'humidity_low',
  'storage_condition_risk',
  'inspection_overdue',
] as const;
export type EnvironmentAlertType = (typeof ENVIRONMENT_ALERT_TYPES)[number];

export const environmentReadingCreateSchema = z.object({
  herbariumId: z.string().uuid(),
  storageUnitId: z.string().uuid().nullable().optional(),
  temperatureC: z.number().min(-50).max(80),
  humidityPct: z.number().min(0).max(100),
  storageCondition: z.enum(STORAGE_CONDITIONS),
  inspectedOn: isoDate.optional(),
  nextInspectionDue: isoDate.nullable().optional(),
  notes: optText(1000),
}).strict();

export const storageThresholdsUpdateSchema = z.object({
  targetTempMin: z.number().min(-50).max(80).nullable().optional(),
  targetTempMax: z.number().min(-50).max(80).nullable().optional(),
  targetHumidityMin: z.number().min(0).max(100).nullable().optional(),
  targetHumidityMax: z.number().min(0).max(100).nullable().optional(),
  inspectionIntervalDays: z.number().int().min(1).max(365).nullable().optional(),
}).strict().refine(
  (v) => v.targetTempMin == null || v.targetTempMax == null || v.targetTempMin <= v.targetTempMax,
  { message: 'Minimum temperature cannot exceed maximum temperature', path: ['targetTempMin'] },
).refine(
  (v) => v.targetHumidityMin == null || v.targetHumidityMax == null || v.targetHumidityMin <= v.targetHumidityMax,
  { message: 'Minimum humidity cannot exceed maximum humidity', path: ['targetHumidityMin'] },
);

export const environmentAlertResolveSchema = z.object({
  note: optText(500),
}).strict();

// ---- 3. Scientific data quality & validation ----
export const QUALITY_CATEGORIES = [
  'scientific_name',
  'collection_date',
  'coordinates',
  'collector',
  'duplicates',
  'metadata',
] as const;
export type QualityCategory = (typeof QUALITY_CATEGORIES)[number];

export const QUALITY_SEVERITIES = ['error', 'warning', 'info'] as const;
export type QualitySeverity = (typeof QUALITY_SEVERITIES)[number];

export const QUALITY_GRADES = ['excellent', 'good', 'fair', 'poor'] as const;
export type QualityGrade = (typeof QUALITY_GRADES)[number];

export const qualityValidateRequestSchema = z.object({
  specimenId: z.string().uuid().optional(),
  herbariumId: z.string().uuid().optional(),
}).strict().refine((v) => Boolean(v.specimenId || v.herbariumId), {
  message: 'Provide specimenId or herbariumId',
  path: ['herbariumId'],
});

export type DigitisationTransitionInput = z.infer<typeof digitisationTransitionSchema>;
export type EnvironmentReadingCreateInput = z.infer<typeof environmentReadingCreateSchema>;
export type StorageThresholdsUpdateInput = z.infer<typeof storageThresholdsUpdateSchema>;
export type QualityValidateRequestInput = z.infer<typeof qualityValidateRequestSchema>;
