import type { Db } from '../../database/db';
import type { AuthContext } from '../../types/express';

export type ProjectRole = 'owner' | 'lead' | 'contributor' | 'viewer';
export interface Membership { role: ProjectRole; status: 'invited' | 'requested' | 'active' | 'declined' | 'removed' }

export async function membershipOf(exec: Db, projectId: string, userId: string): Promise<Membership | undefined> {
  const m = await exec.selectFrom('project_members').select(['project_role', 'status']).where('project_id', '=', projectId).where('user_id', '=', userId).executeTakeFirst();
  return m ? { role: m.project_role, status: m.status } : undefined;
}

export const isActiveMember = (m?: Membership) => m?.status === 'active';
export const canContribute = (m?: Membership) => isActiveMember(m) && (m!.role === 'owner' || m!.role === 'lead' || m!.role === 'contributor');
export const canLead = (m?: Membership) => isActiveMember(m) && (m!.role === 'owner' || m!.role === 'lead');
export const isOwner = (m?: Membership) => isActiveMember(m) && m!.role === 'owner';
/** Administrators control membership and archiving, but do NOT get access to a project's documents or observations. */
export const canAdminister = (actor: AuthContext, m?: Membership) => actor.permissions.has('project:manage') || isOwner(m);

/** Summary visibility: members (any pending state), administrators, or anyone with project:read when the project is 'internal'. */
export function canSeeProject(actor: AuthContext, p: { visibility: string }, m?: Membership) {
  if (actor.permissions.has('project:manage')) return true;
  if (m && ['active', 'invited', 'requested'].includes(m.status)) return true;
  return p.visibility === 'internal' && actor.permissions.has('project:read');
}
