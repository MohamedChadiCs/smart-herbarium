import type { AuthContext } from '../../types/express';

/** A user sees a specimen if they have access to its herbarium, or it is published (public). */
export const hasHerbariumAccess = (actor: AuthContext | null | undefined, herbariumId: string) =>
  !!actor && actor.herbariumIds.includes(herbariumId);

export const canViewSpecimen = (actor: AuthContext | null | undefined, s: { herbarium_id: string; visibility: string; record_status: string }) =>
  hasHerbariumAccess(actor, s.herbarium_id) || (s.visibility === 'public' && s.record_status === 'active');

export interface CoordinateInput { herbarium_id: string; restricted_coordinates: boolean; latitude: number | null; longitude: number | null }
export interface Coordinates { latitude: number; longitude: number; precision: 'exact' | 'generalised' }

const round1 = (n: number) => Math.round(n * 10) / 10;

/**
 * The ONLY place that decides what coordinates a viewer may see.
 * - staff with herbarium access and specimen:update: exact, always
 * - other herbarium members: exact unless the specimen is flagged restricted
 * - everyone else (public, other herbaria): generalised to 0.1 degree (~11 km), nothing if restricted
 */
export function coordinatesFor(actor: AuthContext | null | undefined, c: CoordinateInput): Coordinates | null {
  if (c.latitude == null || c.longitude == null) return null;
  const member = hasHerbariumAccess(actor, c.herbarium_id);
  if (member && actor!.permissions.has('specimen:update')) return { latitude: c.latitude, longitude: c.longitude, precision: 'exact' };
  if (c.restricted_coordinates) return null;
  if (member) return { latitude: c.latitude, longitude: c.longitude, precision: 'exact' };
  return { latitude: round1(c.latitude), longitude: round1(c.longitude), precision: 'generalised' };
}
