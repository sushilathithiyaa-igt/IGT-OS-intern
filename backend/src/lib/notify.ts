import type { Pool } from 'pg';

/** Writes one notification per person (never to the actor). Failures are logged: a notification must not undo the work it describes. */
export async function notify(pool: Pool, p: { to: (string | null | undefined)[]; actorId: string; type: 'assignment' | 'status_change' | 'mention'; taskId?: string | null; message: string }) {
  const ids = [...new Set(p.to.filter((i): i is string => !!i && i !== p.actorId))];
  if (!ids.length) return;
  await pool.query(
    `INSERT INTO public.notifications (user_id, actor_id, type, task_id, message) SELECT u.id, $2, $3, $4, $5 FROM public.users u WHERE u.id = ANY($1) AND u.is_active`,
    [ids, p.actorId, p.type, p.taskId || null, p.message.slice(0, 500)]
  ).catch(err => console.error('notification failed:', err));
}

/** Who follows a task: its creator, the CEO, the heads of its assignees' departments, and anyone @mentioned in the note. */
export async function taskFollowers(pool: Pool, task: { created_by: string | null; assigned_to: string[] | null }, actorId: string, note = ''): Promise<string[]> {
  const r = await pool.query(
    `SELECT u.id, u.name, (u.role = 'super_admin') AS ceo,
            (u.is_head_of_department AND u.department IN (SELECT department FROM public.users WHERE id = ANY($1))) AS head
     FROM public.users u WHERE u.is_active AND u.demo_group IS NOT DISTINCT FROM (SELECT demo_group FROM public.users WHERE id = $2)`, [task.assigned_to || [], actorId]);
  const mentioned = (name: string) => note.includes(`@${name}`) || note.includes(`@${name.split(' ')[0]}`);
  return [task.created_by || '', ...r.rows.filter(u => u.ceo || u.head || (note.includes('@') && mentioned(u.name))).map(u => u.id)].filter(Boolean);
}
