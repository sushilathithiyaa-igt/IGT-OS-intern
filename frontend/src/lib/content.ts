// Social Media content plan: types, labels, colour roles, the API client and the pure derivations (KPIs, heatmap cells).
// Source of truth is the database (backend routes/content.ts). Nothing here talks to a social platform.
const API = process.env.NEXT_PUBLIC_API_URL || 'http://localhost:4000';

export type Stage = 'planned' | 'in_production' | 'awaiting_approval' | 'changes_requested' | 'rejected' | 'approved' | 'scheduled' | 'published' | 'cancelled';
export type Step = 'idea' | 'brief' | 'script' | 'design' | 'editing' | 'internal_review' | 'client_approval';
export type Platform = 'instagram' | 'facebook' | 'linkedin' | 'youtube' | 'x' | 'google_business' | 'whatsapp' | 'other';
export type ContentType = 'reel' | 'poster' | 'carousel' | 'story' | 'short' | 'video' | 'gbp_post' | 'facebook_post' | 'linkedin_post' | 'blog' | 'ad_creative' | 'other';
export type Alert = 'missed' | 'publish_unconfirmed' | 'production_late' | 'at_risk' | null;

export interface ContentEvent { id: string; kind: string; fromStage: Stage | null; toStage: Stage | null; note: string | null; actorId: string | null; actorName: string | null; at: string; changes: { before?: Record<string, string | null>; url?: string; version?: number } | null }
export interface ContentAsset { version: number; id: string; kind: 'document' | 'creative' | 'reference'; label: string; url: string; addedBy: string | null; addedByName: string | null; at: string }
export interface ContentItem {
  id: string; clientId: string; clientName: string; clientCode: string | null; clientColor: string | null; engagementStatus: string | null; isFixture: boolean;
  title: string; platform: Platform; contentType: ContentType; stage: Stage; plannedDate: string;
  scheduledAt: string | null; publishedAt: string | null; publishedUrl: string | null; publishedConfirmation: string | null; publishedConfirmedByName: string | null;
  brief: string | null; creatorId: string | null; creatorName: string | null; approverId: string | null; approverName: string | null; publisherId: string | null; publisherName: string | null;
  branchId: string | null; branchName: string | null; step: Step | null; stageSince: string | null; dueDate: string | null; deliverableMonth: string;
  script: string | null; caption: string | null; hashtags: string | null; needsClientApproval: boolean; clientApprovedBy: string | null; blockedReason: string | null;
  writerId: string | null; writerName: string | null; shooterId: string | null; shooterName: string | null; createdBy: string | null; taskStatus: string | null;
  publications: { platform: Platform; publishedAt: string | null; url: string | null; confirmation: string | null; confirmedByName: string | null }[];
  taskId: string | null; source: string; assetCount: number; revisionCount: number; alert: Alert; createdAt: string; updatedAt: string;
  events?: ContentEvent[]; assets?: ContentAsset[];
}
/** One item of a person's own creative work (GET /content/mine). */
export interface MyContent extends ContentItem { lastFeedback: string | null; handedIn: boolean; maker: boolean; myTurn: boolean }
export interface ContentWindow { from: string; to: string; today: string; timezone: string; items: ContentItem[]; provenance: { classification: string; note: string } }

// Stage roles: one hue per stage + a glyph name + words, so a stage is never colour-only. `scheduled` (violet) and `published` (green) are deliberately far apart:
// scheduled = a time was set; published = someone manually confirmed it is live.
export const STAGE_ORDER: Stage[] = ['planned', 'in_production', 'awaiting_approval', 'changes_requested', 'rejected', 'approved', 'scheduled', 'published', 'cancelled'];
export const STAGE: Record<Stage, { label: string; color: string; glyph: string; hint: string }> = {
  planned:           { label: 'Planned',           color: 'var(--c-viz-slate)',  glyph: 'radio_button_unchecked',  hint: 'On the calendar, work not started' },
  in_production:     { label: 'In production',     color: 'var(--c-viz-blue)',   glyph: 'edit',           hint: 'Being made' },
  awaiting_approval: { label: 'Awaiting approval', color: 'var(--c-warning)',    glyph: 'hourglass_top',  hint: 'Waiting for sign-off' },
  changes_requested: { label: 'Changes requested', color: 'var(--c-viz-coral)',  glyph: 'undo',           hint: 'Sent back for revision' },
  rejected:          { label: 'Rejected',          color: 'var(--c-error)',      glyph: 'block',          hint: 'Not usable: a new version has to be made' },
  approved:          { label: 'Approved',          color: 'var(--c-viz-teal)',   glyph: 'check_circle',   hint: 'Signed off, not yet scheduled' },
  scheduled:         { label: 'Scheduled',         color: 'var(--c-viz-violet)', glyph: 'event',          hint: 'A time is set - not confirmed live' },
  published:         { label: 'Published',         color: 'var(--c-success)',    glyph: 'verified',       hint: 'Confirmed live by a person' },
  cancelled:         { label: 'Cancelled',         color: 'var(--c-viz-slate)',  glyph: 'cancel',         hint: 'Will not be made; not counted' },
};
export const ALERT: Record<Exclude<Alert, null>, { label: string; tone: string; hint: string }> = {
  missed:              { label: 'Missed',               tone: 'var(--c-error)',   hint: 'The planned day has passed and it was never scheduled or published' },
  publish_unconfirmed: { label: 'Not confirmed live',   tone: 'var(--c-error)',   hint: 'The scheduled time has passed and nobody has confirmed it went live' },
  production_late:     { label: 'Late in production',   tone: 'var(--c-error)',   hint: 'The creative was due before today and has not been handed in' },
  at_risk:             { label: 'At risk',              tone: 'var(--c-warning)', hint: 'Due within 2 days and not yet approved' },
};
export const PLATFORM: Record<Platform, { label: string; short: string; color: string }> = {
  instagram:       { label: 'Instagram',       short: 'IG',  color: 'var(--c-viz-coral)' },
  facebook:        { label: 'Facebook',        short: 'FB',  color: 'var(--c-viz-blue)' },
  linkedin:        { label: 'LinkedIn',        short: 'LI',  color: 'var(--c-viz-teal)' },
  youtube:         { label: 'YouTube',         short: 'YT',  color: 'var(--c-viz-violet)' },
  x:               { label: 'X',               short: 'X',   color: 'var(--c-viz-slate)' },
  google_business: { label: 'Google Business', short: 'GBP', color: 'var(--c-viz-amber)' },
  whatsapp:        { label: 'WhatsApp',        short: 'WA',  color: 'var(--c-viz-slate)' },
  other:           { label: 'Other',           short: 'Oth', color: 'var(--c-viz-slate)' },
};
export const CONTENT_TYPE_LABEL: Record<ContentType, string> = {
  reel: 'Reel', poster: 'Poster', carousel: 'Carousel', story: 'Story', short: 'YouTube Short', video: 'Long video', gbp_post: 'Google Business post', facebook_post: 'Facebook post', linkedin_post: 'LinkedIn post', blog: 'Blog', ad_creative: 'Ad creative', other: 'Other',
};
export const TARGET_LABEL: Record<string, string> = { any_video: 'Videos, any format', ...CONTENT_TYPE_LABEL };

// ───────────── production steps (mirror of backend lib/contentWorkflow.ts; the server decides) ─────────────
export const isVideo = (t: ContentType) => t === 'reel' || t === 'short' || t === 'video';
export const productionSteps = (t: ContentType): Step[] => (isVideo(t) ? ['script', 'design', 'editing'] : ['script', 'design']);
export const mainStep = (t: ContentType): Step => (isVideo(t) ? 'editing' : 'design');
export const stepLabel = (t: ContentType, s: Step) => ({ idea: 'Idea', brief: 'Brief', script: isVideo(t) ? 'Script' : 'Copy', design: isVideo(t) ? 'Shoot' : 'Design', editing: 'Editing', internal_review: 'Internal review', client_approval: 'Client approval' })[s];
type StepOwner = Pick<ContentItem, 'contentType' | 'writerId' | 'shooterId' | 'creatorId'>;
export const stepOwner = (i: StepOwner, s: Step) => (s === 'script' ? i.writerId : s === mainStep(i.contentType) ? i.creatorId : s === 'design' ? i.shooterId : null);
export const isWorking = (s: Stage) => s === 'in_production' || s === 'changes_requested' || s === 'rejected';
/** The step after this one that somebody is named for; the last step always follows. */
export const nextStep = (i: StepOwner, s: Step): Step | null => { const p = productionSteps(i.contentType); return p.slice(p.indexOf(s) + 1).find(x => x === mainStep(i.contentType) || !!stepOwner(i, x)) ?? null; };
export const currentStep = (i: ContentItem): Step | null => i.step ?? (i.stage === 'planned' ? (i.brief ? 'brief' : 'idea') : i.stage === 'awaiting_approval' ? 'internal_review' : isWorking(i.stage) ? mainStep(i.contentType) : null);
/** Where an item is, in one or two words: "Editing", "Client approval", "Scheduled". */
export const whereText = (i: ContentItem) => { const s = currentStep(i); return s ? stepLabel(i.contentType, s) : STAGE[i.stage].label; };
export const PLATFORMS = Object.keys(PLATFORM) as Platform[];
export const CONTENT_TYPES = Object.keys(CONTENT_TYPE_LABEL) as ContentType[];

// ───────────── dates (calendar days are plain YYYY-MM-DD strings in the business zone; arithmetic is done in UTC so no browser-zone drift) ─────────────
const utc = (d: string) => new Date(d + 'T00:00:00Z');
export const addDays = (d: string, n: number) => new Date(utc(d).getTime() + n * 86_400_000).toISOString().slice(0, 10);
export const daysBetween = (a: string, b: string) => Math.round((utc(b).getTime() - utc(a).getTime()) / 86_400_000);
export const weekdayShort = (d: string) => utc(d).toLocaleDateString('en-GB', { weekday: 'short', timeZone: 'UTC' });
export const dayLabel = (d: string) => utc(d).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' });
export const dayNumber = (d: string) => utc(d).getUTCDate();
export const monthShort = (d: string) => utc(d).toLocaleDateString('en-GB', { month: 'short', timeZone: 'UTC' });
export const mondayOf = (d: string) => addDays(d, -((utc(d).getUTCDay() + 6) % 7));
export const istDateTime = (iso: string) => new Date(iso).toLocaleString('en-GB', { timeZone: 'Asia/Kolkata', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', hour12: true }) + ' IST';

// ───────────── derivations ─────────────
export const monthOf = (d: string) => d.slice(0, 7);
export const addMonths = (m: string, n: number) => new Date(Date.UTC(+m.slice(0, 4), +m.slice(5, 7) - 1 + n, 1)).toISOString().slice(0, 7);
export const monthLabel = (m: string) => utc(`${m}-01`).toLocaleDateString('en-GB', { month: 'long', year: 'numeric', timeZone: 'UTC' });
export const daysIn = (m: string) => daysBetween(`${m}-01`, `${addMonths(m, 1)}-01`);
export const isReady = (s: Stage) => s === 'approved' || s === 'scheduled' || s === 'published';
export const needsAttention = (i: ContentItem) => i.alert !== null;

export interface Kpis { planned: number; inProduction: number; changesRequested: number; awaitingApproval: number; approved: number; scheduled: number; published: number; attention: number; missed: number; late: number; unconfirmed: number; atRisk: number; total: number }
export function kpis(items: ContentItem[]): Kpis {
  const k: Kpis = { planned: 0, inProduction: 0, changesRequested: 0, awaitingApproval: 0, approved: 0, scheduled: 0, published: 0, attention: 0, missed: 0, late: 0, unconfirmed: 0, atRisk: 0, total: 0 };
  for (const i of items) {
    if (i.stage === 'cancelled') continue; // not part of any figure
    k.total++;
    if (i.stage === 'planned') k.planned++;
    else if (i.stage === 'in_production') k.inProduction++;
    else if (i.stage === 'changes_requested' || i.stage === 'rejected') { k.inProduction++; k.changesRequested++; }
    else if (i.stage === 'awaiting_approval') k.awaitingApproval++;
    else if (i.stage === 'approved') k.approved++;
    else if (i.stage === 'scheduled') k.scheduled++;
    else k.published++;
    if (i.alert) { k.attention++; if (i.alert === 'missed') k.missed++; else if (i.alert === 'production_late') k.late++; else if (i.alert === 'publish_unconfirmed') k.unconfirmed++; else k.atRisk++; }
  }
  return k;
}

// Heatmap cell = the WORST state among that client's items that day: needs-attention > still in progress > ready to go > published.
export type CellState = 'attention' | 'in_progress' | 'ready' | 'published';
export const CELL: Record<CellState, { label: string; color: string; glyph: string }> = {
  attention:   { label: 'Needs attention (missed, late, not confirmed live, or at risk)', color: 'var(--c-error)',   glyph: '!' },
  in_progress: { label: 'In progress (planned, in production, awaiting approval)',  color: 'var(--c-warning)', glyph: '…' },
  ready:       { label: 'Ready (approved or scheduled)',                             color: 'var(--c-viz-blue)', glyph: '✓' },
  published:   { label: 'Published (confirmed live)',                                color: 'var(--c-success)', glyph: '●' },
};
export function cellState(items: ContentItem[]): CellState {
  if (items.some(i => i.alert)) return 'attention';
  if (items.some(i => !isReady(i.stage))) return 'in_progress';
  if (items.some(i => i.stage !== 'published')) return 'ready';
  return 'published';
}

// ───────────── API ─────────────
async function call<T>(path: string, init: RequestInit = {}): Promise<T> {
  const res = await fetch(`${API}/api/content${path}`, { credentials: 'include', headers: { 'Content-Type': 'application/json' }, ...init });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) { const e = new Error(body.error || `Request failed (${res.status})`) as Error & { status?: number; ownerNeeded?: boolean }; e.status = res.status; e.ownerNeeded = !!body.ownerNeeded; throw e; }
  return body as T;
}
export const fetchWindow = (from?: string, to?: string) => call<ContentWindow>(from && to ? `?from=${from}&to=${to}` : '');
export const fetchItem = (id: string) => call<ContentItem>(`/${id}`);
export const createItem = (b: Record<string, unknown>) => call<ContentItem>('', { method: 'POST', body: JSON.stringify(b) });
export const editItem = (id: string, b: Record<string, unknown>) => call<ContentItem>(`/${id}`, { method: 'PATCH', body: JSON.stringify(b) });
export const transitionItem = (id: string, b: { to: Stage; step?: Step; note?: string; scheduledAt?: string; publishedUrl?: string; publishedAt?: string; platform?: Platform; clientApprovedBy?: string }) => call<ContentItem>(`/${id}/transition`, { method: 'POST', body: JSON.stringify(b) });
export const addAsset = (id: string, b: { kind: string; label: string; url: string }) => call<ContentItem>(`/${id}/assets`, { method: 'POST', body: JSON.stringify(b) });
export const removeAsset = (id: string, assetId: string) => call<ContentItem>(`/${id}/assets/${assetId}`, { method: 'DELETE' });
export const blockItem = (id: string, reason: string) => call<ContentItem>(`/${id}/block`, { method: 'POST', body: JSON.stringify({ reason }) });
export const unblockItem = (id: string) => call<ContentItem>(`/${id}/unblock`, { method: 'POST', body: '{}' });

// ───────────── monthly deliverables ─────────────
export interface DeliverableRow {
  clientId: string; clientName: string; branchId: string | null; branchName: string | null; contentType: string; targetId: string | null; target: number | null; repeats: boolean | null;
  planned: number; inProduction: number; awaitingReview: number; approved: number; scheduled: number; published: number; overdue: number; total: number; remaining: number | null; notPlanned: number | null;
}
export interface MonthReport {
  month: string; today: string; day: number; days: number; rows: DeliverableRow[]; canSetTargets: boolean;
  clients: { id: string; name: string; target: number; published: number; overdue: number; notPlanned: number; remaining: number; risk: string[] }[];
  platforms: { platform: Platform; planned: number; live: number }[]; pending: { videos: number; designs: number };
  workload: { userId: string; name: string | null; department: string | null; working: number; corrections: number; late: number; inReview: number; upcoming: number; videos: number; designs: number }[];
  approvals: { who: string | null; kind: 'client' | 'internal'; count: number; oldestHours: number; oldestTitle: string | null; oldestId: string | null }[];
  provenance: { classification: string; note: string };
}
export const setTarget = (b: { clientId: string; branchId: string | null; contentType: string; month: string; quantity: number; repeats: boolean; ownerReason?: string }) => call<{ id: string }>('/targets', { method: 'PUT', body: JSON.stringify(b) });
export const fillTarget = (id: string, month: string) => call<{ created: number }>(`/targets/${id}/fill`, { method: 'POST', body: JSON.stringify({ month }) });

// One dialog for a content item, whichever screen it is opened from (components/social/ContentHost). Screens that list content reload on the second event.
export const openContent = (id: string) => window.dispatchEvent(new CustomEvent('open-content', { detail: { id } }));
export const CONTENT_CHANGED = 'content-changed';
