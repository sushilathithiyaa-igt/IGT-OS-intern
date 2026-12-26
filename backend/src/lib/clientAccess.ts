// Object-level client access. Leadership (admin / ops / super_admin) sees every client. Everyone else sees only clients they
// are involved with: an active assignment, accepted leave cover until it ends, a task they can see (own, created, or their department's when they head it), or a project they lead. This keeps existing
// working relationships intact while hiding unrelated clients. Enforced in SQL on the server; frontend hiding is cosmetic.
import type { Pool } from 'pg';
import { STAFF_ROLES, isStaffRole, taskVisibleSql } from './access';
import { TODAY_SQL } from './businessDate';

export { STAFF_ROLES, isStaffRole };

export const ASSIGNMENT_FUNCTIONS = ['account_owner', 'backup_owner', 'performance_marketing', 'social_media', 'creative', 'editing', 'development', 'operations'];

// `idx` = position of the user-id bind parameter in the surrounding query.
export const involvedClientSql = (alias: string, idx: number) =>
  `${alias}.id IN (
     SELECT client_id FROM public.client_assignments WHERE user_id = $${idx} AND ended_at IS NULL
     UNION SELECT vt.client_id FROM public.tasks vt WHERE ${taskVisibleSql('vt', idx)}
     UNION SELECT client_id FROM public.projects WHERE lead_id = $${idx}
     UNION SELECT client_id FROM public.client_cover WHERE cover_id = $${idx} AND status = 'accepted' AND to_date >= ${TODAY_SQL})`;

export async function canAccessClient(pool: Pool, user: { id: string; role: string }, clientId: string): Promise<boolean> {
  if (isStaffRole(user.role)) return true;
  const r = await pool.query(`SELECT 1 FROM public.clients c WHERE c.id = $1 AND c.archived_at IS NULL AND ${involvedClientSql('c', 2)}`, [clientId, user.id]);
  return r.rows.length > 0;
}

// Work can only be allocated to active employees (disabled / invited accounts keep their history but take nothing new).
export async function assertAssignable(pool: Pool, ids: string[]): Promise<string | null> {
  if (!ids.length) return null;
  const r = await pool.query('SELECT id FROM public.users WHERE id = ANY($1) AND is_active = true', [ids]);
  const ok = new Set(r.rows.map(x => x.id));
  const bad = ids.filter(i => !ok.has(i));
  return bad.length ? 'Work cannot be assigned to a disabled, invited or unknown employee' : null;
}
