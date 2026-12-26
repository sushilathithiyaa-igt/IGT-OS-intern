import { heldBy, heldWhere, loadAccounts } from './accessRegister';
import { TODAY_SQL } from './businessDate';
import type { Db } from './hrPolicy';
import { ROLE_WORD } from './ownership';

// What a leaving employee still holds. Read from the real records each time, so finishing the work anywhere in IGT OS settles it here and nothing can be ticked off that is still open.
export interface Item { key: string; label: string; critical: boolean; open: number; settledBy: 'operations' | 'hr' | 'leadership'; rows: any[] }
export async function openItems(db: Db, userId: string, demoGroup: string | null | undefined): Promise<Item[]> {
  const q = async (sql: string) => (await db.query(sql, [userId])).rows;
  const tasks = await q(`SELECT t.id, t.title, c.name AS "clientName", t.status FROM public.tasks t LEFT JOIN public.clients c ON c.id = t.client_id WHERE $1 = ANY(t.assigned_to) AND t.status NOT IN ('done', 'cancelled') ORDER BY t.deadline_date NULLS LAST, t.title`);
  const owned = await q(`SELECT c.id, c.name, a.function, h.status, s.id AS "successorId", s.name AS "successorName", h.answer_note AS "answerNote" FROM public.client_assignments a JOIN public.clients c ON c.id = a.client_id
      LEFT JOIN public.offboardings o ON o.user_id = a.user_id AND o.status = 'open' LEFT JOIN public.offboarding_handovers h ON h.offboarding_id = o.id AND h.client_id = a.client_id AND h.function = a.function LEFT JOIN public.users s ON s.id = h.successor_id
    WHERE a.user_id = $1 AND a.ended_at IS NULL AND a.confirmed_at IS NOT NULL AND a.function IN ('account_owner', 'backup_owner') ORDER BY c.name, a.function`);
  const cover = await q(`SELECT k.id, c.id AS "clientId", c.name AS "clientName", k.from_date AS "from", k.to_date AS "to" FROM public.client_cover k JOIN public.clients c ON c.id = k.client_id WHERE k.cover_id = $1 AND k.status IN ('asked', 'accepted') AND k.to_date >= ${TODAY_SQL} ORDER BY k.from_date`);
  const projects = await q(`SELECT p.id, p.name, c.name AS "clientName" FROM public.projects p JOIN public.clients c ON c.id = p.client_id WHERE p.lead_id = $1 AND p.archived_at IS NULL AND p.status IN ('planned', 'active', 'on_hold') ORDER BY p.name`);
  const loops = await q(`SELECT l.id, l.title, c.name AS "clientName" FROM public.loop_task_templates l JOIN public.clients c ON c.id = l.client_id WHERE l.is_active AND $1 = ANY(l.assigned_to) ORDER BY l.title`);
  const posts = await q(`SELECT i.id, i.title, c.name AS "clientName" FROM public.content_items i JOIN public.clients c ON c.id = i.client_id WHERE i.archived_at IS NULL AND i.stage NOT IN ('published', 'cancelled') AND $1 IN (i.approver_id, i.publisher_id, i.creator_id, i.writer_id, i.shooter_id) ORDER BY i.planned_date`);
  const prospects = await q(`SELECT id, 'Prospect ' || number || ', ' || organisation AS title FROM public.prospects WHERE owner_id = $1 AND stage NOT IN ('won', 'lost') ORDER BY next_on`);
  const held = heldBy(await loadAccounts(db, demoGroup, heldWhere(2), [userId]), userId);
  const steps = await q(`SELECT id, title, critical, due_date AS "dueDate" FROM public.employee_checklist WHERE user_id = $1 AND kind = 'offboarding' AND done_at IS NULL ORDER BY position`);
  const others = await q(`SELECT a.id, c.id AS "clientId", c.name AS "clientName", a.function FROM public.client_assignments a JOIN public.clients c ON c.id = a.client_id WHERE a.user_id = $1 AND a.ended_at IS NULL AND NOT (a.confirmed_at IS NOT NULL AND a.function IN ('account_owner', 'backup_owner')) ORDER BY c.name`);
  const reports = await q('SELECT id, name FROM public.users WHERE reporting_manager_id = $1 AND is_active ORDER BY name');
  const live = await q(`SELECT id FROM public.users WHERE id = $1 AND account_status <> 'disabled'`);
  const item = (key: string, label: string, settledBy: Item['settledBy'], rows: any[], critical = true): Item => ({ key, label, critical, open: rows.length, settledBy, rows });
  return [
    item('clients', 'Clients to hand over', 'leadership', owned.map(r => ({ ...r, role: ROLE_WORD[r.function as keyof typeof ROLE_WORD], status: r.status ?? 'open' }))),
    item('tasks', 'Open tasks', 'operations', tasks), item('projects', 'Projects they lead', 'operations', projects), item('loops', 'Repeating tasks', 'operations', loops), item('content', 'Posts that need them', 'operations', posts), item('prospects', 'Sales prospects', 'leadership', prospects),
    item('cover', 'Leave cover they agreed to', 'operations', cover),
    item('access', 'Outside accounts', 'operations', held.map(h => ({ accountId: h.account.id, label: h.account.label, platform: h.account.platform, clientName: h.account.clientName, kind: h.kind, grantId: h.grantId, level: h.level, soleAdmin: h.account.risks.some(r => r.key === 'sole_admin') }))),
    item('steps', 'Critical checklist steps', 'hr', steps.filter(s => s.critical)), item('account', 'IGT OS sign-in still works', 'leadership', live),
    item('other_steps', 'Other checklist steps', 'hr', steps.filter(s => !s.critical), false), item('assignments', 'Other client team entries', 'leadership', others, false), item('reports', 'People who report to them', 'hr', reports, false),
  ];
}
export const criticalOpen = (items: Item[]) => items.filter(i => i.critical && i.open);
export const says = (items: Item[]) => items.map(i => `${i.label}${i.key === 'account' ? '' : ` (${i.open})`}`).join(', ');
