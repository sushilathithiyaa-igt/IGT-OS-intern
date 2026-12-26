import { mainStep, ownerColumn, productionSteps, stepLabel } from './lib/contentWorkflow';
import type { PoolClient } from 'pg';
import type { DemoTools } from './demo-app-data';

// Social content and creative production for the ISOLATED demo database. Every client, person, post and proof is fictional; nothing was ever published.
type Ins = (table: string, row: Record<string, any>, raw?: Record<string, string>) => Promise<void>;
const WRITER = 10, SHOOTER = 7, PUBLISHER = 10, PLANNER = 10;

// client, branch, format, monthly quantity, only this month?
const TARGETS: [string, string | null, string, number, boolean?][] = [
  ['LUMA', null, 'any_video', 8], ['LUMA', null, 'poster', 5], ['LUMA', null, 'gbp_post', 3], ['FRSH', null, 'carousel', 4], ['FRSH', null, 'poster', 3], ['FRSH', null, 'video', 2],
  ['IRON', 'Central Gym', 'reel', 4], ['IRON', 'East Gym', 'reel', 3], ['ZENA', null, 'reel', 3], ['ZENA', null, 'story', 4], ['ZENA', null, 'story', 6, true], ['NOVD', null, 'any_video', 2], ['NOVD', null, 'poster', 3], ['MRDN', null, 'reel', 3],
];
interface Post {
  at: string; /** publishing day and creative due day, from today */ day: number; due?: number; type: string; to: string[]; branch?: string; approver?: number; maker?: null;
  script?: string; caption?: string; fixes?: string[]; blocked?: string; client?: string | true; task?: string; waited?: number; live?: string[]; month?: 'next';
}
const P = (at: string, day: number, type: string, to: string, o: Partial<Post> = {}): Post => ({ at, day, type, to: to.split(' '), ...o });
const POSTS: Record<string, Record<string, Post>> = {
  LUMA: {
    'Screen strain: three tips': P('editing', 2, 'reel', 'instagram facebook', { due: 0, script: 'Hook: "Do your eyes burn by 4 pm?"\n1. Look away every 20 minutes.\n2. Blink on purpose.\n3. Move the lamp behind the screen.\nClose: book a check at any branch.', caption: 'Three small habits for tired eyes.', task: 'in_progress' }),
    'Cataract awareness carousel': P('internal_review', 1, 'carousel', 'instagram facebook', { due: -1, waited: 60, caption: 'Five signs worth checking.' }),
    'Clinic timings post': P('published', -4, 'gbp_post', 'google_business'), 'Holiday hours': P('published', -9, 'gbp_post', 'google_business'),
    'Meet the optometrist': P('published', -12, 'reel', 'instagram facebook', { fixes: ['Add the branch name on the last frame'] }), 'Contact lens care': P('published', -8, 'reel', 'instagram youtube'),
    'What happens in an eye test': P('published', -16, 'video', 'youtube'), 'Free check-up day poster': P('published', -6, 'poster', 'instagram facebook'), 'World sight poster': P('published', -14, 'poster', 'instagram'),
    'Children and screens': P('script', 6, 'reel', 'instagram', { due: 3, branch: 'Lakeside' }), 'Patient story: first glasses': P('rejected', 4, 'reel', 'instagram', { due: 1, fixes: ['Music is too loud over the voice', 'The interview needs a new take: the clinic name is wrong'] }),
    'Monsoon eye care poster': P('client_approval', 3, 'poster', 'instagram facebook', { client: true, waited: 30 }), 'Hilltop branch opening': P('approved', 2, 'poster', 'facebook instagram', { branch: 'Hilltop', client: 'Anita Joseph' }), 'Night driving tips': P('idea', 12, 'reel', 'instagram', { month: 'next' }),
  },
  FRSH: {
    'Organic basics carousel': P('changes_requested', 1, 'carousel', 'instagram', { due: 0, fixes: ['Slide 3 has too much text'] }), 'Meet the farmer': P('design', 5, 'video', 'youtube facebook', { due: 3, script: 'Open on the field at sunrise. The farmer explains one crop in one minute.' }),
    'Weekend basket offer': P('scheduled', 2, 'poster', 'facebook instagram'), 'Winter greens carousel': P('published', -10, 'carousel', 'instagram facebook'), 'How the basket is packed': P('published', -7, 'video', 'youtube', { live: ['youtube'] }),
    'Recipe of the week': P('partial', -2, 'carousel', 'instagram facebook', { live: ['instagram'] }), 'Delivery areas poster': P('missed', -3, 'poster', 'facebook', { due: -5 }), 'Zero-waste week': P('brief', 9, 'carousel', 'instagram', { month: 'next' }),
  },
  IRON: {
    'Trainer spotlight': P('editing', 3, 'reel', 'instagram youtube', { branch: 'Central Gym', due: -1, script: 'One trainer, one exercise, one common mistake.', approver: 3 }), 'Five-minute warm-up': P('published', -11, 'reel', 'instagram', { branch: 'Central Gym' }),
    'New equipment tour': P('published', -5, 'reel', 'instagram facebook', { branch: 'Central Gym' }), 'East Gym morning batch': P('unconfirmed', -1, 'reel', 'instagram', { branch: 'East Gym' }), 'Member transformation': P('editing', 5, 'reel', 'instagram', { branch: 'East Gym', due: 2, blocked: 'Waiting for the member to agree in writing to the photos', approver: 3 }),
  },
  ZENA: {
    'Morning class teaser': P('internal_review', 4, 'reel', 'instagram', { due: 1, approver: 10, waited: 5 }), 'Breathing in one minute': P('published', -13, 'reel', 'instagram'), 'Studio story: Monday': P('published', -4, 'story', 'instagram'),
    'Studio story: teacher': P('published', -3, 'story', 'instagram'), 'Studio story: offer': P('design', 1, 'story', 'instagram', { due: 0, task: 'todo' }), 'Evening flow teaser': P('brief', 6, 'reel', 'instagram', { due: 4 }),
  },
  NOVD: {
    'Whitening offer poster': P('approved', 4, 'poster', 'google_business instagram', { client: 'Dr. Paul (demo)' }), 'Brushing myths': P('editing', 5, 'reel', 'instagram', { due: 1, script: 'Myth, fact, tip. Three rounds in 30 seconds.', task: 'todo' }),
    'Gum care poster': P('published', -9, 'poster', 'instagram'), 'Smile gallery poster': P('design', 6, 'poster', 'instagram', { due: 3, maker: null }), 'Festival greeting': P('cancelled', 2, 'poster', 'instagram'),
  },
  MRDN: { 'Showroom walk-around': P('changes_requested', 1, 'reel', 'instagram', { due: -2, fixes: ['Show the number plate blurred', 'The price card is still readable'] }), 'Service day tips': P('script', 5, 'reel', 'instagram', { due: 3, task: 'in_review', script: 'Draft: three checks before a long drive.' }) },
};
const TEXT_STEPS = ['script', 'design', 'editing'];

export async function seedContent(db: PoolClient, ins: Ins, { uid, U, day, tag }: DemoTools) {
  const cid = (code: string) => uid(`client:${code}`), bid = (code: string, b?: string | null) => (b ? uid(`branch:${code}:${b}`) : null);
  const monthStart = `date_trunc('month', ${day(0)})::date`;
  // These clients' social quantities are now counted targets, so the plain text lines for the same thing go.
  await db.query(`DELETE FROM public.client_deliverables WHERE content_type IS NULL AND client_id = ANY($1::uuid[]) AND deliverable_name ~* '(reel|poster|carousel|stor(y|ies)|video|google business)'`, [[...new Set(TARGETS.map(t => cid(t[0])))]]);
  for (const [code, branch, type, n, only] of TARGETS) await ins('client_deliverables', {
    id: uid(`target:${code}:${branch}:${type}:${!!only}`), client_id: cid(code), branch_id: bid(code, branch), content_type: type, quantity_per_month: n, repeats: !only, deliverable_name: type.replace(/_/g, ' ').replace(/^./, c => c.toUpperCase()),
    deliverable_type: 'monthly_recurring', unit: ['any_video', 'reel', 'video', 'short'].includes(type) ? 'videos' : 'posts', updated_by: U(2),
  }, { starts_month: only ? monthStart : `(${monthStart} - interval '1 month')::date` });

  for (const [code, posts] of Object.entries(POSTS)) for (const [title, p] of Object.entries(posts)) {
    const id = uid(`post:${code}:${title}`), type = p.type, main = mainStep(type), made = p.at === 'published' || p.at === 'partial' || p.at === 'unconfirmed' || p.at === 'scheduled' || p.at === 'approved';
    const stage = made ? (p.at === 'partial' ? 'approved' : p.at === 'unconfirmed' ? 'scheduled' : p.at) : ['idea', 'brief', 'missed'].includes(p.at) ? 'planned' : ['internal_review', 'client_approval'].includes(p.at) ? 'awaiting_approval' : TEXT_STEPS.includes(p.at) ? 'in_production' : p.at;
    const step = made || stage === 'cancelled' ? null : p.at === 'missed' ? 'brief' : ['changes_requested', 'rejected'].includes(p.at) ? main : p.at;
    const maker = p.maker === null ? null : U(main === 'editing' ? 7 : 5), scripted = !!p.script || p.at === 'script', approver = p.approver ?? 2, live = p.live ?? (stage === 'published' ? p.to : []);
    const brief = p.at === 'idea' ? null : `${tag} ${title}. One clear message, the client's colours, and the logo at the end.`;
    const people: Record<string, any> = { writer_id: scripted ? U(WRITER) : null, shooter_id: type === 'video' || p.at === 'rejected' ? U(SHOOTER) : null, creator_id: maker };
    const steps = productionSteps(type), at = step && steps.includes(step) ? steps.indexOf(step) : p.at === 'idea' || p.at === 'brief' || p.at === 'missed' ? -1 : steps.length - 1;
    const row = { id, client_id: cid(code), branch_id: bid(code, p.branch), title, platform: p.to[0], content_type: type, stage, step, brief, script: p.script ?? null, caption: p.caption ?? null, hashtags: p.caption ? '#demo #fictional' : null, ...people, approver_id: U(approver), publisher_id: U(PUBLISHER),
      needs_client_approval: !!p.client, client_approved_by: typeof p.client === 'string' ? p.client : null, blocked_reason: p.blocked ?? null, source: 'fixture', created_by: U(PLANNER),
      published_confirmation: stage === 'published' ? 'Fictional proof for the demo: nothing was posted' : null, published_confirmed_by: stage === 'published' ? U(PUBLISHER) : null };
    const evening = `(${day(p.day)}::timestamptz + interval '18 hours')`;
    const isNew = !(await db.query('SELECT 1 FROM public.content_items WHERE id = $1', [id])).rows.length;
    if (!isNew) continue; // already seeded: leave what people did in the demo alone
    await ins('content_items', row, { planned_date: day(p.day), due_date: p.due === undefined ? 'NULL' : day(p.due), deliverable_month: p.month === 'next' ? `(${monthStart} + interval '1 month')::date` : monthStart, stage_since: `(now() - interval '${p.waited ?? 20} hours')`,
      scheduled_at: stage === 'scheduled' ? evening : 'NULL', published_at: stage === 'published' ? evening : 'NULL', blocked_at: p.blocked ? 'now()' : 'NULL' });
    for (const platform of p.to) {
      const on = live.includes(platform);
      await ins('content_publications', { id: uid(`pub:${code}:${title}:${platform}`), content_id: id, platform, url: on ? `https://example.com/demo-proof/${uid(`proof:${code}:${title}:${platform}`)}` : null, url_key: on ? `example.com/demo-proof/${uid(`proof:${code}:${title}:${platform}`)}` : null,
        confirmation: on ? 'Fictional proof for the demo: nothing was posted' : null, confirmed_by: on ? U(PUBLISHER) : null }, { published_at: on ? evening : 'NULL' });
    }
    // Production tasks, one per step that has a person: the same rows My Day shows.
    let current: string | null = null;
    for (const [i, s] of steps.entries()) {
      const owner = people[ownerColumn(type, s)];
      if (!owner || i > at) continue;
      const now = i === at, status = !now || made ? 'done' : stage === 'cancelled' ? 'cancelled' : stage === 'awaiting_approval' ? 'in_review' : p.blocked ? 'blocked' : ['changes_requested', 'rejected'].includes(stage) ? 'rework' : p.task ?? 'todo';
      const task = uid(`ptask:${code}:${title}:${s}`);
      if (now) current = task;
      await ins('tasks', { id: task, title: `${stepLabel(type, s)}: ${title}`, description: brief, client_id: cid(code), branch_id: bid(code, p.branch), category: s === 'script' ? 'social_media' : s === 'design' ? 'design_creative' : 'video_editing', assigned_to: [owner], created_by: U(PLANNER), priority: 'medium', status, tags: [`content:${type}`], type: 'task', content_id: id, content_step: s },
        { deadline_date: day(p.due ?? p.day), completed_at: status === 'done' ? `(${day(Math.min(p.due ?? p.day - 1, -1))}::timestamptz + interval '15 hours')` : 'NULL' });
      const note = status === 'blocked' ? `Blocked: ${p.blocked}` : status === 'rework' ? `Corrections requested: ${p.fixes?.at(-1)}` : status === 'in_review' ? 'Sent for review: ready to check' : null;
      if (note) await ins('task_comments', { id: uid(`pnote:${code}:${title}:${s}`), task_id: task, user_id: status === 'rework' ? U(approver) : owner, content: note });
    }
    if (current) await db.query('UPDATE public.content_items SET task_id = $2 WHERE id = $1', [id, current]);
    // History and versions, oldest first
    const log: [string, string | null, string | null, string | null, number][] = [['created', null, 'planned', null, PLANNER]];
    if (at >= 0 && stage !== 'cancelled') log.push(['stage_changed', 'planned', 'in_production', null, PLANNER]);
    for (const [n, fix] of (p.fixes ?? []).entries()) {
      const last = n === p.fixes!.length - 1 && stage === 'rejected';
      log.push(['stage_changed', 'in_production', 'awaiting_approval', null, 7], [last ? 'rejected' : 'revision_requested', 'awaiting_approval', last ? 'rejected' : 'changes_requested', fix, approver]);
      if (made || n < p.fixes!.length - 1) log.push(['stage_changed', 'changes_requested', 'in_production', null, 7]);
      await ins('content_assets', { id: uid(`cut:${code}:${title}:${n}`), content_id: id, kind: 'creative', label: `Demo file, version ${n + 1}`, url: `https://example.com/demo-files/${uid(`cut:${code}:${title}:${n}`)}`, version: n + 1, added_by: maker });
    }
    if (made || stage === 'awaiting_approval') {
      log.push(['stage_changed', 'in_production', 'awaiting_approval', null, 7]);
      await ins('content_assets', { id: uid(`cut:${code}:${title}:final`), content_id: id, kind: 'creative', label: `Demo file, version ${(p.fixes?.length ?? 0) + 1}`, url: `https://example.com/demo-files/${uid(`cut:${code}:${title}:final`)}`, version: (p.fixes?.length ?? 0) + 1, added_by: maker });
    }
    if (p.at === 'client_approval') log.push(['internally_approved', 'awaiting_approval', 'awaiting_approval', null, approver]);
    if (made) log.push(['approved', 'awaiting_approval', 'approved', typeof p.client === 'string' ? `Approved by ${p.client} (client)` : null, approver]);
    if (stage === 'scheduled') log.push(['scheduled', 'approved', 'scheduled', null, PUBLISHER]);
    for (const l of live) log.push(['published_confirmed', 'approved', stage === 'published' ? 'published' : 'approved', `${l.replace('_', ' ')} - Fictional proof for the demo: nothing was posted`, PUBLISHER]);
    if (p.blocked) log.push(['blocked', null, null, p.blocked, 7]);
    if (stage === 'cancelled') log.push(['cancelled', 'planned', 'cancelled', 'The client moved the greeting to its own team', PLANNER]);
    for (const [n, [kind, from, to, note, who]] of log.entries()) await ins('content_events', { id: uid(`pevt:${code}:${title}:${n}`), content_id: id, kind, from_stage: from, to_stage: to, note, actor_id: kind === 'stage_changed' && who === 7 ? maker ?? U(PLANNER) : U(who) }, { created_at: `(now() - interval '${(log.length - n) * 9} hours')` });
  }
}
