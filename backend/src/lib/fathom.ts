import type { Pool } from 'pg';
import { addDays, businessDay } from './businessDate';
import { demoModeEnabled } from './demoMode';
import { attempt, lastRuns, Problem, readable } from './integrationRuns';
import { bring } from './meetingImport';
import { clean } from './meetingText';
import { askOutside, host } from './outside';

// Brings meetings from Fathom into the meeting inbox: the summary and the action items of ONE team, never the transcript or the list of guests. Everything goes through bring(), so it is cleaned first and nothing is created without a person.
export const FATHOM_FLAG = 'FATHOM_READ_ENABLED', FATHOM_NEEDS = ['FATHOM_API_KEY', 'FATHOM_TEAM'];
const PAGES = 20;
async function live(since: string): Promise<any[]> {
  const items: any[] = []; let cursor = '';
  for (let page = 1; ; page++) {
    if (page > PAGES) throw readable('Fathom has more meetings than IGT OS reads at once. Nothing was changed.');
    const a = await askOutside('Fathom', `${host('https://api.fathom.ai')}/external/v1/meetings?${new URLSearchParams({ created_after: `${since}T00:00:00Z`, include_summary: 'true', include_action_items: 'true', 'teams[]': process.env.FATHOM_TEAM!, ...(cursor ? { cursor } : {}) })}`, { headers: { 'X-Api-Key': process.env.FATHOM_API_KEY! } }, 3);
    if (!Array.isArray(a?.items)) throw readable('Fathom sent something that is not readable. Nothing was changed.'); items.push(...a.items); if (!a.next_cursor) return items; cursor = String(a.next_cursor);
  }
}
const demo = (): any[] => { const at = (n: number) => `${addDays(businessDay(), -n)}T05:30:00Z`; return [
  { recording_id: 900001, title: 'Visionary: new branch opening', recording_start_time: at(1), share_url: 'https://fathom.video/share/demo-900001', default_summary: { markdown_formatted: '## Summary\nThe new branch opens next month.\n\n## Decisions\n- The opening offer is the same in both branches' }, action_items: [{ description: 'Write three posts about the opening', completed: false, assignee: { name: 'Sana Pillai' } }, { description: 'Call the sign maker, 98400 12345', completed: false, assignee: null }, { description: 'Send the old logo', completed: true, assignee: null }] },
  { recording_id: 900002, title: 'Lexa: monthly review', recording_start_time: at(2), share_url: 'https://fathom.video/share/demo-900002', default_summary: { markdown_formatted: '## Summary\nThe search ads bring the right people.' }, action_items: [{ description: 'Check the call button on phones by tomorrow', completed: false, assignee: { name: 'Vikram Joshi' } }] },
  { recording_id: 900003, title: 'Clinic call', recording_start_time: at(2), default_summary: { markdown_formatted: 'Patient name: Example One\nPatient age 45\nUHID 0000\nDiagnosed with a cataract' }, action_items: [] },
]; };
/** Notes in the form the reader understands. An item that is ticked off in Fathom is not proposed again. */
export const notesOf = (x: any) => [String(x.default_summary?.markdown_formatted ?? '').replace(/^#+\s*/gm, '').replace(/\[([^\]]*)\]\([^)]*\)/g, '$1').replace(/\*\*/g, ''), '\nAction items', ...(x.action_items ?? []).filter((i: any) => i && !i.completed && i.description).map((i: any) => `- ${i.assignee?.name ? `${i.assignee.name} to ${String(i.description).charAt(0).toLowerCase()}${String(i.description).slice(1)}` : i.description}`.replace(/\s*\n\s*/g, ' '))].join('\n').trim();
export const readFathom = (pool: Pool, u: { id: string; name: string; role: string; demoGroup?: string | null }) => { const isDemo = demoModeEnabled(); return attempt(pool, 'fathom', isDemo ? 'demo' : 'live', u.id, async () => {
  const before = (await lastRuns(pool, 'fathom')).ok, since = addDays(before ? businessDay(new Date(before)) : businessDay(), before ? -2 : -14), items = isDemo ? demo() : await live(since), problems: Problem[] = []; let changed = 0;
  for (const x of items) {
    const at = new Date(x?.recording_start_time ?? x?.created_at), known = !Number.isNaN(at.getTime()) && Number.isInteger(x?.recording_id), day = known ? businessDay(at) : '';
    if (!known) { problems.push({ ref: 'One meeting', why: 'It is not readable' }); continue; }
    try { const r = await bring(pool, u, { title: x.title || x.meeting_title || 'Meeting without a name', heldOn: day, source: 'fathom', sourceRef: `fathom-${x.recording_id}`, sourceUrl: /^https:\/\/fathom\.video\//.test(x.share_url ?? '') ? x.share_url : null, text: notesOf(x), summary: clean(String(x.default_summary?.markdown_formatted ?? '').replace(/^#+\s*/gm, '')).text }); if (r.isNew || r.added) changed++; }
    catch (e: any) { if (!e?.status) throw e; problems.push({ ref: `A meeting on ${day}`, why: e.message }); } // no name: the name of such a meeting can be what must not be shown
  }
  return { seen: items.length, changed, problems };
}); };
