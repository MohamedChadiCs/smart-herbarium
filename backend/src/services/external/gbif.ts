import { z } from 'zod';
import { env } from '../../config/env';
import { AppError } from '../../utils/errors';

/**
 * Read-only client for the GBIF species match, as documented at https://techdocs.gbif.org/en/openapi/ and
 * https://techdocs.gbif.org/en/data-processing/taxonomy-interpretation (v2 match: GET /v2/species/match with an explicit
 * checklistKey; no authentication; HTTP 429 possible; the v1 Species API is deprecated and is not used here).
 */
export const CHECKLISTS = { col: '7ddf754f-d193-4cc9-b351-99906754a03b', backbone: 'd7dddbf4-2cf0-4f39-9b2a-bb099caae36c' } as const;
export type Checklist = keyof typeof CHECKLISTS;

export class ExternalServiceError extends AppError {
  constructor(message: string, status = 502) { super(status, 'EXTERNAL_SERVICE_ERROR', message); }
}

const response = z.object({
  usage: z.object({ key: z.string(), name: z.string(), canonicalName: z.string().optional(), authorship: z.string().optional(), rank: z.string(), status: z.string().optional() }).passthrough().optional(),
  classification: z.array(z.object({ key: z.string(), name: z.string(), rank: z.string() }).passthrough()).default([]),
  diagnostics: z.object({ matchType: z.string(), confidence: z.number().optional() }).passthrough(),
  synonym: z.boolean().optional(),
}).passthrough();

export interface GbifMatch {
  matched: boolean; reliable: boolean; usageKey: string | null; scientificName: string | null; canonicalName: string | null; authorship: string | null; rank: string | null;
  status: string | null; synonym: boolean | null; matchType: string; confidence: number | null; classification: { key: string; name: string; rank: string }[];
  attribution: { source: 'GBIF'; checklist: Checklist; checklistKey: string; retrievedAt: string; requestUrl: string };
}

let fetchImpl: typeof fetch = (...a) => fetch(...a);
/** Test seam: lets tests supply recorded responses instead of calling the live service. */
export const setFetchForTests = (f: typeof fetch | null) => { fetchImpl = f ?? ((...a) => fetch(...a)); };

async function getJson(url: string): Promise<unknown> {
  let lastErr = 'unknown error';
  for (let attempt = 0; attempt < 2; attempt++) {
    const ctl = new AbortController(); const timer = setTimeout(() => ctl.abort(), env.EXTERNAL_TIMEOUT_MS);
    try {
      const r = await fetchImpl(url, { signal: ctl.signal, headers: { Accept: 'application/json', 'User-Agent': `SmartHerbarium/0.1 (+${env.PUBLIC_BASE_URL})` } });
      if (r.status === 429) throw new ExternalServiceError('GBIF is rate limiting requests; try again later', 503);
      if (r.status >= 500) { lastErr = `GBIF responded with HTTP ${r.status}`; continue; }
      if (!r.ok) throw new ExternalServiceError(`GBIF rejected the request (HTTP ${r.status})`);
      return await r.json();
    } catch (e) {
      if (e instanceof ExternalServiceError) throw e;
      lastErr = (e as Error).name === 'AbortError' ? 'GBIF did not respond in time' : 'Could not reach GBIF';
    } finally { clearTimeout(timer); }
    await new Promise((res) => setTimeout(res, 150));
  }
  throw new ExternalServiceError(lastErr);
}

export async function matchName(name: string, checklist: Checklist = 'col'): Promise<GbifMatch> {
  if (!env.EXTERNAL_SERVICES_ENABLED) throw new ExternalServiceError('External services are disabled by configuration', 503);
  const url = `${env.GBIF_BASE_URL.replace(/\/$/, '')}/v2/species/match?scientificName=${encodeURIComponent(name)}&kingdom=Plantae&checklistKey=${CHECKLISTS[checklist]}`;
  const raw = await getJson(url);
  const parsed = response.safeParse(raw);
  if (!parsed.success) throw new ExternalServiceError('GBIF returned a response in an unexpected format'); // fail closed: never trust unvalidated data
  const d = parsed.data;
  const u = d.usage;
  const matched = !!u && d.diagnostics.matchType !== 'NONE';
  return {
    matched, reliable: matched && d.diagnostics.matchType === 'EXACT' && (d.diagnostics.confidence ?? 0) >= 90,
    usageKey: u?.key ?? null, scientificName: u?.name ?? null, canonicalName: u?.canonicalName ?? null, authorship: u?.authorship ?? null, rank: u?.rank ?? null,
    status: u?.status ?? null, synonym: d.synonym ?? null, matchType: d.diagnostics.matchType, confidence: d.diagnostics.confidence ?? null,
    classification: d.classification.map((c) => ({ key: c.key, name: c.name, rank: c.rank })),
    attribution: { source: 'GBIF', checklist, checklistKey: CHECKLISTS[checklist], retrievedAt: new Date().toISOString(), requestUrl: url },
  };
}
