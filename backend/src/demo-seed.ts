// Controlled LOCAL demo seed: fictional agency (clients -> projects -> tasks -> people) with relationally consistent
// operational data. Safe by construction:
//   - refuses unless DATABASE_URL is a loopback database named *_local / *_demo (same gate as demo login)
//   - every row is fictional and labelled DEMO ([DEMO] in notes/descriptions, DEMO- display codes, @demo.igt.local emails)
//   - deterministic ids + ON CONFLICT DO NOTHING => re-running is a no-op; `--reset` deletes ONLY rows this script owns, then reseeds
//   - demo accounts carry NO usable password (they sign in only through POST /api/demo/login in local demo mode)
// Dates are relative to the day the seed runs (so "overdue" / "due today" stay meaningful); use --reset to re-anchor them.
//   npm run db:demo -w backend            seed
//   npm run db:demo -w backend -- --reset  remove demo rows, then seed again
//   npm run db:demo -w backend -- --isolated   the demo application: a database that holds ONLY fictional people and clients (it refuses
//                                              any other), with connected records for every module. Its clients count as normal active clients.
import dotenv from 'dotenv';
import { Pool, PoolClient } from 'pg';
import crypto from 'crypto';
import { demoModeProblems, DEMO_FLAG_VALUE } from './lib/demoMode';
import { migrate } from './migrate';
import { WORKFLOWS } from './lib/projectStages';
import { seedAppData } from './demo-app-data';
import { seedConnections } from './demo-app-connections';
import { seedMeetings } from './demo-app-meetings';

dotenv.config();

const problems = demoModeProblems({ ...process.env, ENABLE_DEMO_LOGIN: DEMO_FLAG_VALUE });
if (problems.length) {
  console.error('Refusing to seed demo data:\n  - ' + problems.join('\n  - '));
  process.exit(1);
}

// RFC 4122 v5-style deterministic UUID so re-runs hit the same primary keys.
const NS = Buffer.from('igt-os-demo-seed-namespace-v1');
const uid = (key: string): string => {
  const h = crypto.createHash('sha1').update(NS).update(key).digest();
  h[6] = (h[6] & 0x0f) | 0x50; h[8] = (h[8] & 0x3f) | 0x80;
  const x = h.subarray(0, 16).toString('hex');
  return `${x.slice(0, 8)}-${x.slice(8, 12)}-${x.slice(12, 16)}-${x.slice(16, 20)}-${x.slice(20)}`;
};

const DEMO_TAG = '[DEMO]';
const day = (offset: number) => `(CURRENT_DATE + ${Math.trunc(offset)})`; // the session runs in Indian time
const ISOLATED = process.argv.includes('--isolated');

// ---------- people (fictional) ----------
type Person = { n: number; name: string; role: 'admin' | 'ops' | 'team'; dept: string; title: string; head?: boolean; color: string };
const PEOPLE: Person[] = [
  { n: 1, name: 'Aarav Mehta', role: 'admin', dept: 'bd', title: 'Founder & CEO', head: true, color: '#006B50' },
  { n: 2, name: 'Meera Iyer', role: 'ops', dept: 'operations', title: 'Chief Operating Officer', head: true, color: '#4171D9' },
  { n: 3, name: 'Rohan Kapoor', role: 'ops', dept: 'operations', title: 'Head of Delivery', color: '#182B30' },
  { n: 4, name: 'Kavya Nair', role: 'team', dept: 'design', title: 'Senior Designer', head: true, color: '#C2410C' },
  { n: 5, name: 'Dev Malhotra', role: 'team', dept: 'design', title: 'Graphic Designer', color: '#9333EA' },
  { n: 6, name: 'Tarun Singh', role: 'team', dept: 'video', title: 'Lead Video Editor', head: true, color: '#0E7490' },
  { n: 7, name: 'Isha Verma', role: 'team', dept: 'video', title: 'Motion Editor', color: '#BE185D' },
  { n: 8, name: 'Zoya Khan', role: 'team', dept: 'performance_marketing', title: 'Performance Marketing Lead', head: true, color: '#B45309' },
  { n: 9, name: 'Aditya Rao', role: 'team', dept: 'performance_marketing', title: 'Meta Ads Specialist', color: '#15803D' },
  { n: 10, name: 'Sana Pillai', role: 'team', dept: 'social_media', title: 'Social Media Manager', color: '#7C3AED' },
  { n: 11, name: 'Vikram Joshi', role: 'team', dept: 'development', title: 'Lead Developer', head: true, color: '#1D4ED8' },
  { n: 12, name: 'Anjali Das', role: 'team', dept: 'development', title: 'Frontend Developer', color: '#0369A1' },
  { n: 13, name: 'Karthik Menon', role: 'team', dept: 'development', title: 'Backend Developer', color: '#475569' },
  { n: 14, name: 'Rhea Bansal', role: 'team', dept: 'sales', title: 'Sales Lead', head: true, color: '#B91C1C' },
  { n: 15, name: 'Imran Sheikh', role: 'team', dept: 'sales', title: 'Account Manager', color: '#A16207' },
  { n: 16, name: 'Neha Kulkarni', role: 'team', dept: 'operations', title: 'Operations Associate', color: '#4D7C0F' },
  { n: 17, name: 'Priyanka Shetty', role: 'ops', dept: 'operations', title: 'Project Manager', color: '#0F766E' },
  { n: 18, name: 'Farah Qureshi', role: 'team', dept: 'hr', title: 'HR Manager', color: '#A21CAF' },
  { n: 19, name: 'Nikhil Bhat', role: 'team', dept: 'finance', title: 'Finance Manager', color: '#1E40AF' },
  { n: 20, name: 'Leela Thomas', role: 'admin', dept: 'operations', title: 'System Administrator', color: '#334155' },
  { n: 21, name: 'Arjun Pillai', role: 'team', dept: 'operations', title: 'Operations Intern', color: '#65A30D' },
];
const U = (n: number) => `demo-${String(n).padStart(2, '0')}`;
const slug = (s: string) => s.toLowerCase().replace(/[^a-z]+/g, '.');

// ---------- clients ----------
type Client = { code: string; name: string; cat: string; retainer: number; contact: string; color: string; started: number };
const CLIENTS: Client[] = [
  { code: 'LUMA', name: 'Lumina Eye Clinic', cat: 'eye_care', retainer: 55000, contact: 'Dr. Priya Raman', color: '#2563EB', started: -420 },
  { code: 'IRON', name: 'IronForge Fitness', cat: 'fitness', retainer: 42000, contact: 'Kabir Anand', color: '#DC2626', started: -310 },
  { code: 'BRPT', name: "BrightPath Children's Hospital", cat: 'healthcare', retainer: 48000, contact: 'Dr. Sunita Rao', color: '#059669', started: -500 },
  { code: 'LEXA', name: 'Lexicon Law Academy', cat: 'edtech', retainer: 30000, contact: 'Adv. Harish Menon', color: '#7C3AED', started: -200 },
  { code: 'MRDN', name: 'Meridian Motors', cat: 'automotive', retainer: 36000, contact: 'Siddharth Pai', color: '#EA580C', started: -150 },
  { code: 'GRNT', name: 'Granite & Co Builders', cat: 'construction', retainer: 28000, contact: 'Ramesh Gowda', color: '#57534E', started: -90 },
  { code: 'NOVD', name: 'Nova Dental Studio', cat: 'healthcare', retainer: 38000, contact: 'Dr. Lakshmi Iyer', color: '#0891B2', started: -260 },
  { code: 'FRSH', name: 'FreshCrate Organics', cat: 'other', retainer: 26000, contact: 'Tanvi Shah', color: '#16A34A', started: -120 },
  { code: 'ZENA', name: 'Zen Arc Yoga Studio', cat: 'fitness', retainer: 22000, contact: 'Maya Krishnan', color: '#DB2777', started: -75 },
  { code: 'VISN', name: 'Visionary Opticals', cat: 'eye_care', retainer: 34000, contact: 'Arvind Nair', color: '#CA8A04', started: -230 },
];

// ---------- projects ----------
type Project = { key: string; client: string; name: string; status: 'planned' | 'active' | 'on_hold' | 'completed'; lead: number; start: number; target: number; desc: string; repo?: string };
const PROJECTS: Project[] = [
  { key: 'luma-web', client: 'LUMA', name: 'Website Redesign', status: 'active', lead: 11, start: -45, target: 25, desc: 'Redesign of the clinic website with online appointment enquiry.', repo: 'https://github.com/demo-igt/lumina-web' },
  { key: 'luma-social', client: 'LUMA', name: 'Monthly Social Content', status: 'active', lead: 10, start: -120, target: 40, desc: 'Recurring Instagram + Google Business content.' },
  { key: 'iron-camp', client: 'IRON', name: 'Summer Membership Campaign', status: 'active', lead: 8, start: -30, target: 20, desc: 'Meta + Google lead generation for summer memberships.' },
  { key: 'iron-brand', client: 'IRON', name: 'Brand Refresh', status: 'active', lead: 4, start: -25, target: 14, desc: 'Logo refinement, colour system and poster templates.' },
  { key: 'brpt-video', client: 'BRPT', name: 'Parent Education Video Series', status: 'active', lead: 6, start: -40, target: 18, desc: 'Six-part explainer video series for parents.' },
  { key: 'brpt-portal', client: 'BRPT', name: 'Appointment Booking Portal', status: 'on_hold', lead: 11, start: -60, target: 50, desc: 'Booking portal paused pending the hospital IT security review.', repo: 'https://github.com/demo-igt/brightpath-portal' },
  { key: 'lexa-funnel', client: 'LEXA', name: 'Admissions Funnel', status: 'active', lead: 8, start: -50, target: 30, desc: 'Landing pages + ads for the next admissions intake.' },
  { key: 'mrdn-reels', client: 'MRDN', name: 'Showroom Launch Reels', status: 'active', lead: 6, start: -20, target: 9, desc: 'Launch reels and walk-around videos for the new showroom.' },
  { key: 'mrdn-site', client: 'MRDN', name: 'Website Maintenance', status: 'completed', lead: 12, start: -100, target: -10, desc: 'Quarterly maintenance and speed fixes.' },
  { key: 'grnt-site', client: 'GRNT', name: 'Corporate Website', status: 'planned', lead: 11, start: 5, target: 75, desc: 'Corporate site with project portfolio.' },
  { key: 'novd-gbp', client: 'NOVD', name: 'Google Business Profile Optimisation', status: 'active', lead: 10, start: -35, target: 12, desc: 'Profile clean-up, weekly posts and review replies.' },
  { key: 'novd-brand', client: 'NOVD', name: 'Brand Identity', status: 'completed', lead: 4, start: -150, target: -60, desc: 'New logo and stationery.' },
  { key: 'frsh-launch', client: 'FRSH', name: 'Launch Social Campaign', status: 'active', lead: 10, start: -28, target: 16, desc: 'Launch content calendar across Instagram and YouTube.' },
  { key: 'zena-promo', client: 'ZENA', name: 'Class Promo Videos', status: 'active', lead: 6, start: -15, target: 22, desc: 'Short promo videos for new class batches.' },
  { key: 'visn-ads', client: 'VISN', name: 'Lead Generation Ads', status: 'active', lead: 8, start: -80, target: 35, desc: 'Always-on Meta lead gen for eye tests.' },
];

// ---------- tasks ----------
// [project, title, category, assignees, priority, status, deadlineOffset, estMin, tags, createdBy]
type T = [string, string, string, number[], string, string, number, number, string[], number];
const TASKS: T[] = [
  ['luma-web', 'Homepage hero + service grid build', 'web_development', [12], 'high', 'in_progress', 4, 480, [], 11],
  ['luma-web', 'Appointment enquiry form + email routing', 'web_development', [13], 'high', 'in_progress', 6, 360, [], 11],
  ['luma-web', 'Site map and wireframes sign-off', 'strategy', [11], 'medium', 'done', -12, 240, [], 3],
  ['luma-web', 'QA pass on mobile breakpoints', 'web_development', [12], 'medium', 'todo', 14, 180, ['qa'], 11],
  ['luma-web', 'Cataract surgery landing page copy', 'content_writing', [10], 'medium', 'in_review', 1, 150, [], 11],
  ['luma-social', 'Cataract awareness carousel (5 slides)', 'social_media', [4], 'high', 'in_review', 0, 210, ['content:carousel', 'platform:instagram'], 10],
  ['luma-social', 'Eye-care tips reel: screen strain', 'video_editing', [6], 'medium', 'in_progress', 2, 300, ['content:reel', 'platform:instagram'], 10],
  ['luma-social', 'World Sight Day poster', 'design_creative', [5], 'medium', 'todo', 5, 120, ['content:poster', 'platform:instagram'], 10],
  ['luma-social', 'Weekly Google Business post', 'social_media', [10], 'low', 'done', -3, 45, ['content:gbp', 'platform:google'], 10],
  ['iron-camp', 'Summer offer ad creatives (6 variants)', 'design_creative', [5], 'critical', 'in_progress', -1, 360, ['content:poster', 'platform:meta'], 8],
  ['iron-camp', 'Meta campaign build + audience setup', 'performance_marketing', [9], 'high', 'in_progress', 0, 240, [], 8],
  ['iron-camp', 'Conversion tracking audit (pixel + CAPI)', 'performance_marketing', [8], 'high', 'blocked', -2, 180, [], 8],
  ['iron-camp', 'Weekly performance report', 'performance_marketing', [9], 'medium', 'todo', 3, 90, [], 8],
  ['iron-brand', 'Logo refinement round 2', 'design_creative', [4], 'high', 'in_review', -1, 300, [], 3],
  ['iron-brand', 'Poster template system (3 formats)', 'design_creative', [5], 'medium', 'in_progress', 7, 420, ['content:poster'], 4],
  ['iron-brand', 'Colour + type guidelines doc', 'design_creative', [4], 'low', 'todo', 12, 180, [], 4],
  ['brpt-video', 'Episode 1 rough cut', 'video_editing', [6], 'high', 'done', -9, 600, ['content:youtube'], 6],
  ['brpt-video', 'Episode 2 edit + captions', 'video_editing', [7], 'high', 'in_review', 1, 540, ['content:youtube'], 6],
  ['brpt-video', 'Episode 3 edit', 'video_editing', [6], 'medium', 'in_progress', 6, 540, ['content:youtube'], 6],
  ['brpt-video', 'Episode thumbnails (1-3)', 'design_creative', [5], 'medium', 'todo', 4, 150, ['content:youtube'], 6],
  ['brpt-portal', 'Security review responses', 'web_development', [13], 'high', 'blocked', -6, 240, [], 11],
  ['brpt-portal', 'Booking API contract', 'web_development', [13], 'medium', 'paused', 20, 300, [], 11],
  ['lexa-funnel', 'Admissions landing page v2', 'web_development', [12], 'high', 'in_progress', 3, 420, [], 8],
  ['lexa-funnel', 'Google Search campaign (CLAT keywords)', 'performance_marketing', [9], 'high', 'in_progress', 1, 240, [], 8],
  ['lexa-funnel', 'Testimonial video cut-down', 'video_editing', [7], 'medium', 'todo', 8, 240, ['content:reel'], 8],
  ['lexa-funnel', 'Webinar reminder WhatsApp flow', 'whatsapp_automation', [13], 'medium', 'done', -5, 180, [], 8],
  ['mrdn-reels', 'Showroom walk-around reel', 'video_editing', [6], 'critical', 'in_progress', -2, 480, ['content:reel', 'platform:instagram'], 3],
  ['mrdn-reels', 'Launch-day story pack (8 stories)', 'design_creative', [5], 'high', 'todo', 1, 180, ['content:story', 'platform:instagram'], 3],
  ['mrdn-reels', 'Launch teaser reel (15s)', 'video_editing', [7], 'high', 'done', -4, 240, ['content:reel', 'platform:instagram'], 3],
  ['mrdn-reels', 'Launch caption bank + hashtags', 'content_writing', [10], 'low', 'done', -6, 90, [], 3],
  ['mrdn-site', 'Core Web Vitals fixes', 'web_development', [12], 'medium', 'done', -14, 360, [], 11],
  ['mrdn-site', 'Monthly maintenance report', 'operations', [16], 'low', 'done', -11, 60, [], 3],
  ['grnt-site', 'Discovery workshop notes', 'strategy', [11], 'medium', 'todo', 6, 120, [], 3],
  ['grnt-site', 'Portfolio content collection', 'operations', [16], 'medium', 'todo', 10, 120, [], 3],
  ['novd-gbp', 'Profile category + services clean-up', 'seo', [10], 'medium', 'done', -20, 120, [], 10],
  ['novd-gbp', 'Weekly Google Business post', 'social_media', [10], 'low', 'todo', 2, 45, ['content:gbp', 'platform:google'], 10],
  ['novd-gbp', 'Review response batch (12 reviews)', 'social_media', [10], 'medium', 'in_progress', 0, 90, ['content:gbp'], 10],
  ['novd-gbp', 'Teeth whitening offer poster', 'design_creative', [5], 'medium', 'in_review', 2, 120, ['content:poster', 'platform:google'], 10],
  ['novd-brand', 'Stationery print-ready files', 'design_creative', [4], 'low', 'done', -70, 180, [], 4],
  ['frsh-launch', 'Launch week content calendar', 'strategy', [10], 'high', 'done', -18, 180, [], 3],
  ['frsh-launch', 'Product carousel: Organic basics', 'social_media', [5], 'medium', 'in_progress', 1, 200, ['content:carousel', 'platform:instagram'], 10],
  ['frsh-launch', 'Founder story reel', 'video_editing', [7], 'medium', 'in_review', -1, 360, ['content:reel', 'platform:instagram'], 10],
  ['frsh-launch', 'Unboxing YouTube Short', 'video_editing', [7], 'low', 'todo', 9, 240, ['content:youtube', 'platform:youtube'], 10],
  ['frsh-launch', 'Story polls: favourite basket', 'social_media', [10], 'low', 'todo', 3, 60, ['content:story', 'platform:instagram'], 10],
  ['zena-promo', 'Morning flow promo (30s)', 'video_editing', [6], 'medium', 'in_progress', 5, 300, ['content:reel', 'platform:instagram'], 3],
  ['zena-promo', 'Batch announcement poster', 'design_creative', [5], 'medium', 'todo', 3, 120, ['content:poster'], 3],
  ['visn-ads', 'Free eye-test lead ads: refresh creatives', 'design_creative', [4], 'high', 'in_progress', 2, 240, ['content:poster', 'platform:meta'], 8],
  ['visn-ads', 'Lead quality review with front desk', 'performance_marketing', [8], 'medium', 'todo', 4, 90, [], 8],
  ['visn-ads', 'Monthly ads report', 'performance_marketing', [9], 'medium', 'done', -2, 120, [], 8],
  ['visn-ads', 'Retargeting audience cleanup', 'performance_marketing', [9], 'low', 'cancelled', -8, 60, [], 8],
  ['luma-web', 'Doctor profile pages', 'web_development', [12, 13], 'medium', 'todo', 18, 360, [], 11],
  ['iron-camp', 'Trainer spotlight reel', 'video_editing', [7], 'medium', 'todo', 6, 270, ['content:reel', 'platform:instagram'], 8],
];

async function seed(client: PoolClient) {
  // ---- users ----
  for (const p of PEOPLE) {
    await client.query(
      `INSERT INTO public.users (id, name, email, role, department, password_hash, must_change_password, is_active, color, employee_id, title, is_head_of_department, is_demo, demo_group)
       VALUES ($1,$2,$3,$4,$5,'DEMO-NO-PASSWORD',false,true,$6,$7,$8,$9,true,'fixture') ON CONFLICT (id) DO NOTHING`,
      [U(p.n), p.name, `${slug(p.name)}@demo.igt.local`, p.role, p.dept, p.color, `DEMO-${String(p.n).padStart(3, '0')}`, p.title, !!p.head]
    );
  }

  // Accounts seeded before M4 had the social media manager under performance marketing.
  await client.query(`UPDATE public.users SET department = 'social_media' WHERE id = $1 AND is_demo AND department = 'performance_marketing'`, [U(10)]);
  const heads: Record<string, number> = { design: 4, video: 6, performance_marketing: 8, development: 11, sales: 14 };
  for (const p of PEOPLE) {
    const boss = p.n === 1 ? null : p.head || p.role !== 'team' || !heads[p.dept] ? (p.n === 2 || p.role === 'admin' ? 1 : 2) : heads[p.dept];
    if (boss) await client.query('UPDATE public.users SET reporting_manager_id = $2 WHERE id = $1 AND is_demo AND reporting_manager_id IS NULL', [U(p.n), U(boss)]);
  }

  // ---- clients + recurring deliverables ----
  const DELIVERABLES: Record<string, [string, number, string][]> = {
    LUMA: [['Instagram carousels', 4, 'posts'], ['Reels', 4, 'videos'], ['Google Business posts', 8, 'posts']],
    IRON: [['Offer posters', 6, 'creatives'], ['Meta ads management', 1, 'retainer']],
    BRPT: [['Explainer videos', 2, 'videos'], ['Social posters', 8, 'posters']],
    LEXA: [['Admissions ad creatives', 6, 'creatives'], ['Google Ads management', 1, 'retainer']],
    MRDN: [['Showroom reels', 4, 'videos'], ['Story packs', 4, 'packs']],
    GRNT: [['Project showcase posts', 4, 'posts']],
    NOVD: [['Google Business posts', 8, 'posts'], ['Review responses', 12, 'replies'], ['Offer posters', 2, 'posters']],
    FRSH: [['Instagram carousels', 4, 'posts'], ['Reels', 4, 'videos'], ['Story sets', 8, 'sets']],
    ZENA: [['Promo videos', 2, 'videos'], ['Class posters', 4, 'posters']],
    VISN: [['Lead ad creatives', 6, 'creatives'], ['Meta ads management', 1, 'retainer']],
  };
  for (const c of CLIENTS) {
    await client.query(
      `INSERT INTO public.clients (id, name, short_code, category, primary_contact_name, primary_contact_email, monthly_retainer_inr, contract_start_date, contract_status, color_hex, notes, is_test_fixture)
       VALUES ($1,$2,$3,$4,$5,$6,$7,${day(c.started)},'active',$8,$9,true) ON CONFLICT (id) DO NOTHING`,
      [uid(`client:${c.code}`), c.name, c.code, c.cat, c.contact, `contact@${c.code.toLowerCase()}.demo.igt.local`, c.retainer, c.color, `${DEMO_TAG} Fictional client for local demonstration.`]
    );
    for (const [name, qty, unit] of DELIVERABLES[c.code] ?? []) {
      await client.query(
        `INSERT INTO public.client_deliverables (id, client_id, deliverable_name, deliverable_type, quantity_per_month, unit, description)
         VALUES ($1,$2,$3,'monthly_recurring',$4,$5,$6) ON CONFLICT (id) DO NOTHING`,
        [uid(`deliv:${c.code}:${name}`), uid(`client:${c.code}`), name, qty, unit, `${DEMO_TAG} ${name} per month`]
      );
    }
  }

  // ---- projects ----
  for (const p of PROJECTS) {
    await client.query(
      `INSERT INTO public.projects (id, client_id, name, description, status, start_date, target_date, completed_at, lead_id, repo_url, created_by)
       VALUES ($1,$2,$3,$4,$5,${day(p.start)},${day(p.target)},${p.status === 'completed' ? `${day(p.target)}::timestamptz` : 'NULL'},$6,$7,$8) ON CONFLICT (id) DO NOTHING`,
      [uid(`project:${p.key}`), uid(`client:${p.client}`), p.name, `${DEMO_TAG} ${p.desc}`, p.status, U(p.lead), p.repo ?? null, U(3)]
    );
    await client.query(
      `INSERT INTO public.project_events (id, project_id, event_type, note, actor_id) VALUES ($1,$2,'created',$3,$4) ON CONFLICT (id) DO NOTHING`,
      [uid(`pevent:${p.key}`), uid(`project:${p.key}`), `${DEMO_TAG} Project created`, U(3)]
    );
  }

  // ---- tasks (+ time logs, audit trail, comments, notifications) ----
  const projectClient = new Map(PROJECTS.map(p => [p.key, p.client]));
  let i = 0;
  const taskIds: string[] = [];
  for (const [proj, title, cat, assignees, prio, status, dl, est, tags, createdBy] of TASKS) {
    i++;
    const id = uid(`task:${i}`);
    taskIds.push(id);
    const code = `DEMO-${String(i).padStart(3, '0')}`;
    const doneAt = status === 'done' ? `${day(Math.min(dl, 0))}::timestamptz + interval '16 hours'` : 'NULL';
    await client.query(
      `INSERT INTO public.tasks (id, title, description, client_id, project_id, category, assigned_to, created_by, priority, status, deadline_date, time_estimate_minutes, tags, display_code, completed_at, created_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,${day(dl)},$11,$12,$13,${doneAt}, now() - interval '${14 + (i % 9)} days') ON CONFLICT (id) DO NOTHING`,
      [id, title, `${DEMO_TAG} ${title}`, uid(`client:${projectClient.get(proj)}`), uid(`project:${proj}`), cat, assignees.map(U), U(createdBy), prio, status, est, tags, code]
    );
    await client.query(
      `INSERT INTO public.audit_logs (id, task_id, user_id, action, new_value) VALUES ($1,$2,$3,'task_created',$4) ON CONFLICT (id) DO NOTHING`,
      [uid(`tlog:created:${i}`), id, U(createdBy), JSON.stringify({ title, demo: true })]
    );
    if (status === 'done') {
      await client.query(
        `INSERT INTO public.audit_logs (id, task_id, user_id, action, old_value, new_value) VALUES ($1,$2,$3,'marked_done',$4,$5) ON CONFLICT (id) DO NOTHING`,
        [uid(`tlog:done:${i}`), id, U(assignees[0]), JSON.stringify({ status: 'in_review' }), JSON.stringify({ status: 'done' })]
      );
    }
    // Logged time exists only where work has actually started; it stays near the estimate so reports reconcile.
    if (['done', 'in_review', 'in_progress'].includes(status)) {
      const factor = status === 'in_progress' ? 0.45 : 0.9 + ((i % 4) * 0.05);
      const mins = Math.round(est * factor);
      await client.query(
        `INSERT INTO public.time_logs (id, task_id, user_id, started_at, ended_at, duration_minutes, note)
         VALUES ($1,$2,$3, (${day(Math.min(dl, 0) - 1)}::timestamptz + interval '10 hours'), (${day(Math.min(dl, 0) - 1)}::timestamptz + interval '10 hours' + make_interval(mins => $4::int)), $4::int, $5) ON CONFLICT (id) DO NOTHING`,
        [uid(`time:${i}`), id, U(assignees[0]), mins, `${DEMO_TAG} logged work`]
      );
    }
    // Assignment notification for open work; overdue work additionally notifies the creator.
    if (!['done', 'cancelled'].includes(status)) {
      await client.query(
        `INSERT INTO public.notifications (id, user_id, actor_id, type, task_id, message, read) VALUES ($1,$2,$3,'assignment',$4,$5,$6) ON CONFLICT (id) DO NOTHING`,
        [uid(`notif:assign:${i}`), U(assignees[0]), U(createdBy), id, `${DEMO_TAG} You were assigned: ${title}`, i % 3 === 0]
      );
      if (dl < 0) {
        await client.query(
          `INSERT INTO public.notifications (id, user_id, actor_id, type, task_id, message, read) VALUES ($1,$2,NULL,'overdue',$3,$4,false) ON CONFLICT (id) DO NOTHING`,
          [uid(`notif:overdue:${i}`), U(createdBy), id, `${DEMO_TAG} Overdue by ${-dl} day(s): ${title}`]
        );
      }
    }
    if (status === 'in_review') {
      await client.query(
        `INSERT INTO public.task_comments (id, task_id, user_id, content) VALUES ($1,$2,$3,$4) ON CONFLICT (id) DO NOTHING`,
        [uid(`comment:${i}`), id, U(assignees[0]), `${DEMO_TAG} Ready for review - please check and approve.`]
      );
    }
  }

  // ---- blockers (point at tasks that are actually blocked) ----
  const blockedTasks: [number, string, string, string, number, number][] = [
    [12, 'Pixel access pending from client', 'client', 'high', 8, 3],
    [21, 'Hospital IT security review not closed', 'client', 'critical', 11, 2],
  ];
  for (const [n, reason, party, sev, owner, esc] of blockedTasks) {
    const t = TASKS[n - 1];
    await client.query(
      `INSERT INTO public.blockers (id, task_id, client_id, title, reason, blocking_party, severity, owner_id, escalation_owner_id, expected_resolution, next_action, created_by)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,${day(5)},$10,$8) ON CONFLICT (id) DO NOTHING`,
      [uid(`blocker:${n}`), taskIds[n - 1], uid(`client:${projectClient.get(t[0])}`), t[1], `${DEMO_TAG} ${reason}`, party, sev, U(owner), U(esc), 'Escalate on the next client call']
    );
  }

  // ---- change requests ----
  const CRS: [string, string, string, string, string, string][] = [
    ['LUMA', 'luma-web', 'Add multilingual (Tamil) pages', 'content_change', 'medium', 'pending'],
    ['IRON', 'iron-camp', 'Add a second offer variant to the campaign', 'scope_change', 'high', 'accepted'],
    ['MRDN', 'mrdn-reels', 'Re-cut reel with new music licence', 'design_change', 'low', 'pending'],
  ];
  for (let k = 0; k < CRS.length; k++) {
    const [cc, proj, title, cls, prio, decision] = CRS[k];
    await client.query(
      `INSERT INTO public.change_requests (id, client_id, project_name, title, description, source, requested_by, classification, priority, decision, decided_by, decided_at, created_by)
       VALUES ($1,$2,$3,$4,$5,'email',$6,$7,$8,$9,$10,$11,$12) ON CONFLICT (id) DO NOTHING`,
      [uid(`cr:${k}`), uid(`client:${cc}`), PROJECTS.find(p => p.key === proj)!.name, title, `${DEMO_TAG} ${title}`, CLIENTS.find(c => c.code === cc)!.contact, cls, prio, decision,
        decision === 'pending' ? null : U(2), decision === 'pending' ? null : new Date().toISOString(), U(3)]
    );
  }

  // ---- campaigns (derived figures are computed from the stored counts, not invented) ----
  const CAMPAIGNS: [string, string, string, string, number, number, number, number, number, number][] = [
    ['IRON', 'Summer Membership - Meta Leads', 'meta', 'running', 60000, 31800, 412000, 9650, 212, 38],
    ['IRON', 'Brand Search - Google', 'google', 'running', 20000, 11200, 58000, 3100, 74, 21],
    ['LEXA', 'CLAT Admissions - Google Search', 'google', 'running', 45000, 27300, 94000, 5200, 143, 29],
    ['LEXA', 'Admissions Webinar - WhatsApp', 'whatsapp', 'completed', 8000, 7600, 21000, 2400, 96, 41],
    ['VISN', 'Free Eye Test - Meta Leads', 'meta', 'running', 40000, 24100, 305000, 7400, 268, 57],
    ['LUMA', 'Cataract Awareness - Meta Reach', 'meta', 'paused', 30000, 9800, 520000, 6100, 61, 12],
    ['NOVD', 'Whitening Offer - Google Local', 'google', 'planned', 15000, 0, 0, 0, 0, 0],
    ['MRDN', 'Showroom Launch - YouTube', 'youtube', 'planned', 50000, 0, 0, 0, 0, 0],
  ];
  for (let k = 0; k < CAMPAIGNS.length; k++) {
    const [cc, name, type, status, budget, spend, imp, clicks, leads, conv] = CAMPAIGNS[k];
    await client.query(
      `INSERT INTO public.campaigns (id, client_id, campaign_name, campaign_type, start_date, end_date, budget_inr, spend_inr, impressions, clicks, leads, conversions, cpl_inr, status, notes, created_by)
       VALUES ($1,$2,$3,$4,${day(status === 'planned' ? 7 : -30)},${day(status === 'completed' ? -5 : 25)},$5,$6,$7,$8,$9,$10,$11,$12,$13,$14) ON CONFLICT (id) DO NOTHING`,
      [uid(`campaign:${k}`), uid(`client:${cc}`), name, type, budget, spend, imp, clicks, leads, conv, leads ? Math.round((spend / leads) * 100) / 100 : null, status, `${DEMO_TAG} Spend, clicks and leads are fictional.`, U(8)]
    );
  }

  // ---- invoices: one per client per month from retainer; statuses follow the age of the invoice ----
  let inv = 0;
  for (const c of CLIENTS) {
    for (const monthsAgo of [2, 1, 0]) {
      inv++;
      const status = monthsAgo === 2 ? 'paid' : monthsAgo === 1 ? (inv % 4 === 0 ? 'overdue' : 'paid') : 'pending';
      await client.query(
        `INSERT INTO public.invoices (id, invoice_number, client_id, amount_inr, status, issue_date, due_date)
         VALUES ($1,$2,$3,$4,$5,(date_trunc('month', CURRENT_DATE) - ($6 || ' months')::interval)::date,(date_trunc('month', CURRENT_DATE) - ($6 || ' months')::interval + interval '14 days')::date) ON CONFLICT (id) DO NOTHING`,
        [uid(`invoice:${inv}`), `DEMO-INV-${String(inv).padStart(3, '0')}`, uid(`client:${c.code}`), c.retainer, status, monthsAgo]
      );
    }
  }

  // ---- attendance (last 5 weekdays) + leave ----
  const weekdays: number[] = [];
  for (let d = 0; weekdays.length < 5; d--) { const dt = new Date(); dt.setDate(dt.getDate() + d); if (![0, 6].includes(dt.getDay())) weekdays.push(d); }
  for (const p of PEOPLE) {
    for (const d of weekdays) {
      const late = (p.n + Math.abs(d)) % 7 === 0;
      const inH = late ? '10:20' : `09:${String(30 + ((p.n * 3) % 25)).padStart(2, '0')}`;
      await client.query(
        `INSERT INTO public.attendance_logs (id, user_id, date, clock_in, clock_out, status)
         SELECT $1,$2::varchar,${day(d)},(${day(d)}::timestamp + $3::time),${d === 0 ? 'NULL' : `(${day(d)}::timestamp + time '18:30')`},$4
          WHERE (${day(d)}::timestamp + $3::time) <= now()
            AND NOT EXISTS (SELECT 1 FROM public.leave_requests l WHERE l.user_id = $2::varchar AND l.status = 'approved' AND ${day(d)}::date BETWEEN l.from_date AND l.to_date) ON CONFLICT DO NOTHING`,
        [uid(`att:${p.n}:${new Date(Date.now() + d * 86_400_000).toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' })}`), U(p.n), inH, late ? 'late' : 'present']
      );
    }
  }
  const LEAVES: [number, string, number, number, string, string][] = [
    [5, 'casual', 3, 4, 'Family function', 'approved'],
    [9, 'sick', -2, -2, 'Fever', 'approved'],
    [12, 'casual', 10, 12, 'Travel', 'pending'],
    [16, 'earned', 20, 24, 'Planned vacation', 'pending'],
    [21, 'casual', 6, 6, 'College exam', 'pending'],
  ];
  for (const [n, type, from, to, reason, status] of LEAVES) {
    const exists = await client.query(`SELECT 1 FROM public.leave_requests WHERE user_id=$1 AND reason=$2`, [U(n), `${DEMO_TAG} ${reason}`]);
    if (exists.rowCount) continue;
    await client.query(
      `INSERT INTO public.leave_requests (user_id, user_name, type, from_date, to_date, reason, reporting_manager, status)
       VALUES ($1,$2,$3,${day(from)},${day(to)},$4,'Meera Iyer',$5)`,
      [U(n), PEOPLE[n - 1].name, type, `${DEMO_TAG} ${reason}`, status]
    );
  }

  // ---- meetings (action items reference real demo tasks) ----
  const MEETINGS: [string, string, number[], string][] = [
    ['IRON', 'IronForge - campaign kickoff', [10, 11], 'Agreed budget split between Meta and Google; creatives due before launch.'],
    ['BRPT', "BrightPath - episode review", [17, 18], 'Episode 1 approved; episode 2 captions to be reviewed by Dr. Rao.'],
    ['LUMA', 'Lumina - website progress review', [0, 1], 'Homepage build on track; enquiry form routing pending clinic email.'],
    ['VISN', 'Visionary - lead quality sync', [47], 'Front desk reports good lead quality; refresh creatives this week.'],
  ];
  for (let k = 0; k < MEETINGS.length; k++) {
    const [cc, title, taskNs, summary] = MEETINGS[k];
    const actionItems = taskNs.map(n => ({ title: TASKS[n][1], assignee: PEOPLE.find(p => p.n === TASKS[n][3][0])!.name, taskCode: `DEMO-${String(n + 1).padStart(3, '0')}` }));
    await client.query(
      `INSERT INTO public.meetings (id, title, client_id, created_by, transcript_snippet, analysis_preference, result, tasks_created, created_at)
       VALUES ($1,$2,$3,$4,$5,'summary',$6,$7, now() - ($8 || ' days')::interval) ON CONFLICT (id) DO NOTHING`,
      [uid(`meeting:${k}`), title, uid(`client:${cc}`), U(3), `${DEMO_TAG} Fictional meeting notes.`, JSON.stringify({ summary, actionItems, demo: true }), taskNs.map(n => taskIds[n]), k + 1]
    );
  }
}

async function main() {
  const pool = new Pool({ connectionString: process.env.DATABASE_URL, ssl: false });
  await migrate(pool); // ensure 0006 (is_demo) exists
  const client = await pool.connect();
  try {
    await client.query("SET TIME ZONE 'Asia/Kolkata'");
    await client.query('BEGIN');
    if (ISOLATED) {
      const real = (await client.query(`SELECT (SELECT count(*) FROM public.users WHERE NOT is_demo)::int AS users, (SELECT count(*) FROM public.clients WHERE notes IS NULL OR notes NOT LIKE $1)::int AS clients`, [`${DEMO_TAG}%`])).rows[0];
      if (real.users || real.clients) throw new Error(`--isolated needs a database with only fictional records; this one has ${real.users} other people and ${real.clients} other clients. Use a new, empty database.`);
    }
    if (process.argv.includes('--reset')) {
      // Deletes only rows this script owns: demo-flagged users, and clients tagged [DEMO] (cascades to their projects/tasks/etc.).
      await client.query(`DELETE FROM public.clients WHERE notes LIKE $1`, [`${DEMO_TAG}%`]);
      await client.query(`DELETE FROM public.leave_requests WHERE reason LIKE $1`, [`${DEMO_TAG}%`]);
      await client.query(`DELETE FROM public.users WHERE is_demo = true AND demo_group = 'fixture'`); // never the actual-team demo accounts
    }
    await seed(client);
    if (ISOLATED) {
      await seedAppData(client, { uid, U, day, tag: DEMO_TAG }, WORKFLOWS, new Map(CLIENTS.map(c => [c.code, c.contact])), new Map(PROJECTS.map(p => [p.key, { client: p.client, lead: p.lead, target: p.target }])));
      // Here the fictional clients ARE the business: they count on every dashboard and appear in every picker.
      await client.query(`UPDATE public.clients SET is_test_fixture = false, engagement_status = COALESCE(engagement_status, 'Active Retainer') WHERE notes LIKE $1 AND short_code <> 'INTL'`, [`${DEMO_TAG}%`]);
    }
    await client.query('COMMIT');
    if (ISOLATED) { await seedMeetings(pool); await seedConnections(pool); } // through the real import, so it needs what was just saved
    const counts = await client.query(`SELECT
      (SELECT count(*) FROM public.users WHERE is_demo) users,
      (SELECT count(*) FROM public.clients WHERE notes LIKE '${DEMO_TAG}%') clients,
      (SELECT count(*) FROM public.projects WHERE description LIKE '${DEMO_TAG}%') projects,
      (SELECT count(*) FROM public.tasks WHERE display_code LIKE 'DEMO-%') tasks,
      (SELECT count(*) FROM public.campaigns WHERE notes LIKE '${DEMO_TAG}%') campaigns,
      (SELECT count(*) FROM public.invoices WHERE invoice_number LIKE 'DEMO-%') invoices`);
    console.log('Demo seed complete:', counts.rows[0]);
  } catch (e) {
    await client.query('ROLLBACK');
    console.error('Demo seed failed:', (e as Error).message);
    process.exitCode = 1;
  } finally {
    client.release();
    await pool.end();
  }
}
main();
