import { db, type Db } from '../../database/db';
import type { AuthContext } from '../../types/express';
import { hasHerbariumAccess } from '../specimens/specimens.policy';
import { isActiveMember, membershipOf } from '../projects/projects.policy';

export interface ObsAccessRow { id: string; author_id: string; project_id: string | null; specimen_id: string; herbarium_id: string; specimen_visibility: string; specimen_status: string }

export async function loadObservationRow(exec: Db, id: string): Promise<ObsAccessRow | undefined> {
  return exec.selectFrom('observations as o').innerJoin('specimens as s', 's.id', 'o.specimen_id')
    .select(['o.id', 'o.author_id', 'o.project_id', 'o.specimen_id', 's.herbarium_id', 's.visibility as specimen_visibility', 's.record_status as specimen_status']).where('o.id', '=', id).executeTakeFirst();
}

/**
 * Visibility rule:
 *  - the author always sees their own observation;
 *  - an observation inside a project is visible ONLY to that project's active members (private research stays private);
 *  - a standalone observation is visible to people with access to the specimen's herbarium.
 */
export async function canViewObservation(exec: Db, actor: AuthContext, o: ObsAccessRow): Promise<boolean> {
  if (o.author_id === actor.userId) return true;
  if (o.project_id) return isActiveMember(await membershipOf(exec, o.project_id, actor.userId));
  return hasHerbariumAccess(actor, o.herbarium_id);
}
export const canViewObservationById = async (actor: AuthContext, id: string) => { const o = await loadObservationRow(db, id); return !!o && canViewObservation(db, actor, o); };
