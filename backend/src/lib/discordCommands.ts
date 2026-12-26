import crypto from 'crypto';
import type { Pool } from 'pg';
import { Cx, forPerson, loadRules, needsMe, pendingItems } from './approvals';
import { answer } from './cortexFacts';
import { tx } from './hrPeople';
import { logAudit } from './auditLog';

// Commands typed in Discord. Discord signs every request; a request that is not signed, too old, or from another server is refused. Being in a channel gives no right: the person has to be linked, and gets what the same person gets in IGT OS.
// Nothing is created or decided from Discord. A new task is a link to a form in IGT OS, and answers are visible to the asking person only.
export const DISCORD_FLAG = 'DISCORD_COMMANDS_ENABLED', DISCORD_NEEDS = ['DISCORD_PUBLIC_KEY', 'DISCORD_APP_ID', 'DISCORD_GUILD_ID', 'FRONTEND_URL'];
export const discordOn = () => process.env[DISCORD_FLAG] === 'yes' && DISCORD_NEEDS.every(n => !!process.env[n]);
const hash = (code: string) => crypto.createHash('sha256').update(code).digest('hex'), LETTERS = 'ABCDEFGHJKMNPQRSTVWXYZ23456789', MAX_AGE = 5 * 60;
const site = () => (process.env.FRONTEND_URL || '').split(',')[0].trim().replace(/\/$/, '');

export function signed(raw: Buffer, signature: unknown, timestamp: unknown, now = Date.now()): boolean {
  const key = process.env.DISCORD_PUBLIC_KEY || '';
  if (typeof signature !== 'string' || typeof timestamp !== 'string' || !/^[0-9a-f]{128}$/i.test(signature) || !/^[0-9a-f]{64}$/i.test(key) || !/^\d{1,12}$/.test(timestamp) || Math.abs(now / 1000 - Number(timestamp)) > MAX_AGE) return false;
  try { return crypto.verify(null, Buffer.concat([Buffer.from(timestamp), raw]), { key: Buffer.concat([Buffer.from('302a300506032b6570032100', 'hex'), Buffer.from(key, 'hex')]), format: 'der', type: 'spki' }, Buffer.from(signature, 'hex')); } catch { return false; }
}
/** A new code replaces the older one. */
export async function newCode(pool: Pool, userId: string) {
  const code = Array.from({ length: 10 }, () => LETTERS[crypto.randomInt(LETTERS.length)]).join('');
  const r = await pool.query(`INSERT INTO public.discord_codes (user_id, code_hash, expires_at) VALUES ($1, $2, now() + interval '10 minutes') ON CONFLICT (user_id) DO UPDATE SET code_hash = $2, expires_at = now() + interval '10 minutes' RETURNING expires_at AS "expiresAt"`, [userId, hash(code)]); return { code, expiresAt: r.rows[0].expiresAt };
}
const person = async (pool: Pool, discordId: string) => { const u = (await pool.query(`SELECT u.id, u.name, u.role, u.department, u.is_head_of_department, u.demo_group FROM public.connection_links l JOIN public.users u ON u.id = l.user_id WHERE l.provider = 'discord' AND l.external_id = $1 AND l.ended_at IS NULL AND u.is_active AND NOT u.must_change_password`, [discordId])).rows[0]; return u && { id: u.id, name: u.name || '', role: u.role, department: u.department || '', isHead: u.is_head_of_department, demoGroup: u.demo_group }; };
const say = (content: string) => ({ type: 4, data: { content: content.slice(0, 1900), flags: 64, allowed_mentions: { parse: [] } } }), plain = (t: string) => t.replace(/[\\*_~`|>@<#[\]()]/g, '\\$&').replace(/\s+/g, ' ');

async function link(pool: Pool, discordId: string, typed: string) {
  const code = typed.toUpperCase().replace(/[^A-Z0-9]/g, '');
  const done = await tx(pool, async db => {
    const u = (await db.query(`DELETE FROM public.discord_codes c USING public.users u WHERE c.code_hash = $1 AND c.expires_at > now() AND u.id = c.user_id AND u.is_active RETURNING u.id, u.name`, [hash(code)])).rows[0]; if (!u) return null;
    // the newest proof counts: older links of this person and of this Discord account end
    await db.query(`UPDATE public.connection_links SET ended_at = now(), ended_by = $1 WHERE provider = 'discord' AND ended_at IS NULL AND (external_id = $2 OR user_id = $1)`, [u.id, discordId]);
    await db.query(`INSERT INTO public.connection_links (provider, external_id, user_id, linked_by) VALUES ('discord', $1, $2, $2)`, [discordId, u.id]); return u;
  });
  if (!done) return say(`This code is not valid any more. Get a new one in IGT OS: ${site()}/my-profile`);
  await logAudit(pool, { actorId: done.id, actorName: done.name, action: 'discord_linked', entity: 'Connection', entityRef: 'Discord', entityId: done.id }); return say('This Discord account now belongs to you in IGT OS. Try /igt today.');
}
/** Shows on the connections page that Discord reaches us. One line an hour is enough. */
const heard = (pool: Pool) => pool.query(`INSERT INTO public.integration_runs (provider, mode, finished_at, ok, seen) SELECT 'discord', 'live', now(), true, 1 WHERE NOT EXISTS (SELECT 1 FROM public.integration_runs WHERE provider = 'discord' AND mode = 'live' AND started_at > now() - interval '1 hour')`);
export async function interaction(pool: Pool, raw: Buffer, signature: unknown, timestamp: unknown): Promise<{ status: number; body: object }> {
  if (!discordOn()) return { status: 404, body: { error: 'Not found' } }; if (!signed(raw, signature, timestamp)) return { status: 401, body: { error: 'The signature is not valid' } };
  let i: any; try { i = JSON.parse(raw.toString('utf8')); } catch { return { status: 400, body: { error: 'Not readable' } }; }
  if (i?.application_id !== process.env.DISCORD_APP_ID) return { status: 401, body: { error: 'This request is for another app' } };
  if (i.type === 1) { await heard(pool); return { status: 200, body: { type: 1 } }; }
  if (i.type !== 2 || i.data?.name !== 'igt') return { status: 400, body: { error: 'Unknown request' } };
  if (i.guild_id !== process.env.DISCORD_GUILD_ID) return { status: 200, body: say('This works only in the server of the company.') };
  const id = i.member?.user?.id, sub = i.data.options?.[0], typed = String(sub?.options?.[0]?.value ?? '').trim().slice(0, 300); if (typeof id !== 'string' || !/^\d{5,25}$/.test(id)) return { status: 400, body: { error: 'Not readable' } };
  await heard(pool); if (sub?.name === 'link') return { status: 200, body: await link(pool, id, typed) };
  const me = await person(pool, id); if (!me) return { status: 200, body: say(`This Discord account is not linked to anybody in IGT OS. Get a code under My profile: ${site()}/my-profile`) };
  if (sub?.name === 'today' || sub?.name === 'late') {
    const a = await answer(pool, me as any, sub.name === 'late' ? 'what is late in my tasks' : 'what is due today in my tasks');
    return { status: 200, body: say(a.lines.length ? `${a.title}:\n${a.lines.slice(0, 10).map(l => `• ${plain(l.text).slice(0, 120)} (${plain(l.sub ?? '').slice(0, 80)})`).join('\n')}${a.lines.length + a.more > 10 ? `\nand ${a.lines.length + a.more - 10} more` : ''}\n${site()}/my-workspace` : `${a.title}: nothing.`) };
  }
  if (sub?.name === 'waiting') { // only how many: titles of approvals can hold amounts
    const cx = await Cx.open(pool), rules = await loadRules(pool), n = (await pendingItems(cx)).map(x => forPerson(cx, x, me as any, rules)).filter(x => x && needsMe(x, me as any)).length;
    return { status: 200, body: say(n ? `${n} ${n === 1 ? 'thing waits' : 'things wait'} for your decision: ${site()}/people/approvals` : 'Nothing waits for your decision.') };
  }
  if (sub?.name === 'task') return { status: 200, body: say(`Nothing is saved yet. Open IGT OS, write it there and check it: ${site()}/ai`) };
  return { status: 200, body: say('I know: link, today, late, waiting, task.') };
}
