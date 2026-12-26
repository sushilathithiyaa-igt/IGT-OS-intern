// ============================================================
// INVICTUS OS — Master Data Store v3
// All mock data. Replace with PostgreSQL queries when ready.
// ============================================================

// Re-export dashboard types for consumers
import { taskRights } from '@/lib/taskRights';
export type { AttendanceLog, AdAccountBalance, GitHubDevActivity, GitHubRepo, Lead, CampaignLog, MeetingEvent, GitHubCommit, AdRechargeEvent, DevProject, SocialAccount } from './seed_meetings';

export type Priority = 'critical' | 'high' | 'medium' | 'low';
/** Task status in words, everywhere a status is shown as text. */
export const STATUS_LABELS: Record<TaskStatus, string> = { todo: 'To do', in_progress: 'In progress', paused: 'Paused', blocked: 'Blocked', in_review: 'In review', rework: 'Corrections', done: 'Done', cancelled: 'Cancelled' };
export type TaskStatus = 'todo' | 'in_progress' | 'paused' | 'rework' | 'in_review' | 'blocked' | 'done' | 'cancelled';
export type TaskCategory =
  | 'performance_marketing'
  | 'social_media'
  | 'video_editing'
  | 'design_creative'
  | 'web_development'
  | 'whatsapp_automation'
  | 'strategy'
  | 'operations'
  | 'content_writing'
  | 'seo';

export type RoleTag =
  | 'video_editor'
  | 'designer'
  | 'performance_marketer'
  | 'web_developer'
  | 'ai_developer'
  | 'developer'
  | 'ops'
  | 'sales'
  | 'leadership';

export interface Notification {
  id: string;
  userId: string; // The recipient
  actorId: string; // The person who triggered it
  type: 'mention' | 'status_change' | 'assignment';
  taskId: string;
  message: string;
  read: boolean;
  createdAt: string; // ISO timestamp
}

export interface Campaign {
  id: string;
  clientId: string;
  name: string;                   // "LASIK: Break Up With Glasses"
  platform: 'google' | 'meta' | 'youtube' | 'jio_hotstar' | 'linkedin' | 'other';
  status: 'live' | 'paused' | 'pending' | 'problem' | 'ended';
  objective: string;              // "lead_generation" | "brand_awareness" | "traffic"
  assignedTo: string[];           // team member IDs
  monthlyBudgetINR: number;
  adAccountId: string;            // platform account ID
  landingPageUrl?: string;
  creativeTaskIds: string[];      // linked task IDs
  startDate: string;
  endDate?: string;
  weeklyLogs: string[];           // CampaignWeeklyLog IDs
  notes: string;
  // Performance Marketing Metrics
  cpl?: number;
  cpm?: number;
  conversions?: number;
  impressions?: number;
  policyIssues?: string[];
  pausedAt?: string;
}

export interface CampaignWeeklyLog2 {
  id: string;
  campaignId: string;
  weekStarting: string; // ISO Date string
  impressions: number;
  clicks: number;
  spendINR: number;
  leads: number;
}

// ─────────────────────────────────────────────────────────────
// TIME ENTRY LEDGER (v3 — the source of truth for all analytics)
// ─────────────────────────────────────────────────────────────
export interface TimeEntry {
  id: string;
  taskId: string;
  userId: string;       // WHO logged it — critical for multi-assignee tasks
  startedAt: string;    // ISO timestamp
  endedAt: string;      // ISO timestamp
  minutes: number;      // computed: Math.floor((endedAt - startedAt) / 60000)
  source: 'timer' | 'manual';
  note?: string;
  migrated?: boolean;   // true = synthesized from v2 aggregate on upgrade
}

export interface TaskApproval {
  id: string;
  requestedBy: string;
  approver: string;
  type: 'budget' | 'task_completion' | 'self_assignment' | 'time_log';
  status: 'pending' | 'approved' | 'rejected';
  requestMessage?: string;
  responseMessage?: string;
  decidedBy?: string;
  createdAt?: string;
  meta?: { minutes?: number | null };
}

export interface Task {
  id: string;
  clientId: string;
  projectId?: string | null; // client project this task belongs to (same client)
  branchId?: string | null;  // branch of a multi-branch client
  branchName?: string | null;
  contentId?: string;        // set when this is a production step of a post in the content plan; the two move together
  contentStep?: 'script' | 'design' | 'editing';
  title: string;
  description: string;
  category: TaskCategory;
  assignedTo: string[];
  createdBy: string;
  priority: Priority;
  status: TaskStatus;

  // Hierarchical tasks
  type?: 'goal' | 'task' | 'subtask';
  parentId?: string;

  // Assets & Submission
  assets?: { id?: string; name: string; url: string; isFile?: boolean; sizeBytes?: number }[];

  // Review Cycle
  reviewComments?: {
    id: string;
    authorId: string;
    text: string;
    createdAt: string;
    rejectionReason?: 'brief_unclear' | 'brand_mismatch' | 'quality' | 'client_changed_mind';
  }[];

  // Time and Date
  startTime?: string;       // ISO date string for hour-based Gantt
  deadline: string | null;  // ISO date string
  estimatedHours: number;
  loggedMinutes: number;    // cached display total; ledger is source of truth

  // Completion tracking (v3 — set ONCE on → done; cleared on reopen)
  completedAt?: string;     // ISO timestamp
  completedBy?: string;     // userId

  // Task subtype (v3 — for production analytics)
  taskType?: string;        // e.g. 'poster', 'reel_edit', 'landing_page'

  // Set only on occurrences generated by a LoopTask template (backend's tasks.recurrence_id)
  // — lets the UI show a repeat badge on this specific instance.
  recurrenceId?: string;

  // Shoot-specific (nullable except on shoot tasks)
  shootDate?: string;
  location?: string;
  freelancerName?: string;
  freelancerFeeINR?: number;
  footageUsability?: 'usable' | 'partial' | 'unusable';
  usabilityReason?: 'shake' | 'lighting' | 'audio' | 'framing';

  // Approvals
  approvals?: TaskApproval[];

  createdAt: string;
  updatedAt: string;
  tags: string[];
  dependencies?: string[];
}

export interface Client {
  id: string;
  code: string;
  name: string;
  category: string;
  monthlyRetainerINR: number;
  agencyFeeINR: number;
  contractStatus: 'active' | 'paused' | 'churned';
  clientStatus?: 'active' | 'on_hold' | 'at_risk' | 'churned';
  onHoldReason?: string;
  lastClientContactAt?: string;
  primaryContact: string;
  notes: string;
  budgetUtilization?: number;
  color?: string;
  website?: string;
  isInternal?: boolean; // WhatsNexus, HAGGLE, Invictus internal = true
  // Client master (user-confirmed 2026-10-20). engagementStatus is the authority; null/undefined = not in the master (unclassified / demo).
  engagementStatus?: 'Active Retainer' | 'Active Project' | 'On Hold' | 'Completed / Historical' | null;
  services?: string[];                    // staff only; preserved from the master, scope pending verification
  serviceScopeReview?: boolean;
  assignmentReview?: boolean;
  engagementNote?: string;
  sourceReference?: string;
  dataSource?: string;                    // provenance marker, e.g. client-master-2026-10-20
  engagementConfirmedOn?: string;
  isTestFixture?: boolean;                // fictional automated-test client: never part of operational statistics
  archivedAt?: string | null;
}

export interface ClientMonthlyMetrics {
  id: string;
  clientId: string;
  month: string; // e.g. '2026-07'
  servicesOffered: string[];
  budgetAllocated: number;
  budgetSpent: number;
  leadsGenerated: number;
  costPerLead: number;
  conversions: number;
  roas: number;
  timeEstimateMinutes?: number;
  estimatedHours?: number;
  dependencies?: string[];
}

export interface TeamMember {
  id: string;
  name: string;
  email: string;
  title?: string;
  role: 'super_admin' | 'admin' | 'ops' | 'team' | 'member' | 'viewer';
  department: string;
  initials: string;
  hoursThisWeek: number;
  weeklyTarget: number;
  color: string;
  permissions: string[];
  monthlySalaryINR: number; // v3 — real salary for cost analytics
  roleTag: RoleTag;         // v3 — for role-specific analytics views
  isHeadOfDepartment?: boolean; // v3 — for notification routing
  accountStatus?: 'invited' | 'active' | 'disabled'; // from the roster; undefined = treat as active (mock/legacy rows)
  departmentKey?: string;       // raw backend department enum (bd, operations, design, ..., social_media)
  password?: string; // Phase 12 - User credentials (mock)
  mustChangePassword?: boolean; // Forces password change on first login
  
  // Profile Extended Info
  phoneNumber?: string;
  emergencyContact?: string;
  employeeId?: string;
  dateJoined?: string;
  averageWorkTime?: string; // e.g., "9:30 AM - 6:30 PM"
  currentScore?: number; // Out of 100 or 10
  leavesTaken?: number;
  leavesAvailable?: number;
}

export interface AuditEntry {
  id: string;
  timestamp: string;
  actor: string;
  actorId: string;
  action: string;
  entity: string;
  entityRef: string;
  entityId?: string; // stable id (e.g. task.id) — falls back to entityRef title match if absent
  clientName: string;
  meta: string;
}

export interface Deliverable {
  id: string;
  clientId: string;
  title: string;
  status: 'pending' | 'in_progress' | 'done';
  dueDate: string;
}

export interface ClientCredential {
  id: string;
  clientId: string;
  platform: 'instagram' | 'youtube' | 'facebook' | 'website' | 'hosting';
  username: string;
  passwordStr: string;
  url?: string;
  notes?: string;
}

export interface PaymentRecord {
  id: string;
  clientId: string;
  cycleMonth: string; // e.g. "2026-07"
  invoiceNumber: string;
  amountDue: number;
  amountPaid: number;
  dueDate: string;
  paidDate?: string;
  status: 'paid' | 'partial' | 'pending' | 'overdue';
  overduedays: number; // computed: today - dueDate
  reminderSentAt?: string;
}

export interface SocialMetric {
  id: string;
  clientId: string;
  platform: 'instagram' | 'youtube';
  followers: number;
  reach: number;
  engagementRate: number;
  views?: number;
  watchTimeHours?: number;
  lastUpdated: string;
}

// ─────────────────────────────────────────────────────────────
// TASK TYPE OPTIONS — per category, for NewTaskModal dropdown
// ─────────────────────────────────────────────────────────────
export const TASK_TYPE_OPTIONS: Record<TaskCategory, string[]> = {
  design_creative: ['poster', 'carousel', 'story', 'ad_creative', 'logo', 'branding_kit', 'ui_mockup', 'landing_page_design', 'deck', 'revision_round'],
  video_editing:   ['reel_edit', 'long_form_edit', 'raw_cut', 'motion_graphics', 'subtitles', 'thumbnail', 'revision_round'],
  web_development: ['landing_page', 'full_site', 'feature', 'bug_fix', 'maintenance', 'speed_optimization', 'integration'],
  performance_marketing: ['campaign_setup', 'optimization_pass', 'report', 'audience_research', 'ad_copy', 'landing_qa'],
  social_media:    ['post_batch', 'calendar_planning', 'engagement', 'caption_writing'],
  whatsapp_automation: ['product_feature', 'product_bug', 'client_onboarding', 'integration', 'infra'],
  strategy: ['planning', 'research', 'consultation'],
  operations: ['admin', 'meeting', 'hr', 'finance'],
  content_writing: ['blog_post', 'copywriting', 'script', 'newsletter'],
  seo: ['audit', 'keyword_research', 'on_page', 'backlinking']
};

// ─────────────────────────────────────────────────────────────
// TASK TYPE BENCHMARKS — target hours per subtype (admin-editable)
// ─────────────────────────────────────────────────────────────
export const DEFAULT_BENCHMARKS: Record<string, number> = {
  poster: 1.5, carousel: 2.5, story: 0.75, ad_creative: 2,
  logo: 8, ui_mockup: 4, landing_page_design: 4,
  reel_edit: 3, long_form_edit: 8, raw_cut: 2, thumbnail: 0.75, subtitles: 1,
  landing_page: 16, bug_fix: 3, feature: 12, speed_optimization: 6,
};

export const TASK_TYPE_LABELS: Record<string, string> = {
  poster: 'Poster', carousel: 'Carousel', story: 'Story', ad_creative: 'Ad Creative',
  logo: 'Logo', brand_kit: 'Brand Kit', ui_mockup: 'UI Mockup', landing_page_design: 'LP Design', thumbnail: 'Thumbnail',
  reel_edit: 'Reel Edit', long_form_edit: 'Long-Form Edit', raw_cut: 'Raw Cut', motion_graphics: 'Motion Graphics',
  subtitles: 'Subtitles', revision_round: 'Revision Round',
  landing_page: 'Landing Page', full_site: 'Full Site', feature: 'Feature', bug_fix: 'Bug Fix',
  maintenance: 'Maintenance', speed_optimization: 'Speed Optimization', integration: 'Integration',
  campaign_setup: 'Campaign Setup', optimization_pass: 'Optimization Pass', report: 'Report',
  audience_research: 'Audience Research', ad_copy: 'Ad Copy', landing_qa: 'Landing QA',
  post_batch: 'Post Batch', calendar_planning: 'Calendar Planning', engagement: 'Engagement', caption_writing: 'Caption Writing',
  product_feature: 'Product Feature', product_bug: 'Product Bug', client_onboarding: 'Client Onboarding',
  infra: 'Infrastructure',
};

const TAILWIND_COLOR_MAP: Record<string, string> = {
  'bg-primary': '#2563EB',
  'bg-emerald-500': '#10B981',
  'bg-orange-500': '#F97316',
  'bg-pink-500': '#EC4899',
  'bg-rose-500': '#F43F5E',
  'bg-teal-500': '#14B8A6',
  'bg-violet-500': '#8B5CF6',
  'bg-blue-500': '#3B82F6',
  'bg-indigo-500': '#6366F1',
  'bg-cyan-500': '#06B6D4',
  'bg-sky-500': '#0EA5E9',
  'bg-fuchsia-500': '#D946EF',
  'bg-amber-500': '#F59E0B',
  'bg-lime-500': '#84CC16',
  'bg-slate-500': '#64748B',
};

// Avatars render white initials on the member colour, so the colour is darkened (never lightened) until white text reaches WCAG AA 4.5:1.
function withWhiteTextContrast(hex: string, min = 4.5): string {
  const m = /^#([0-9a-f]{6})$/i.exec(hex);
  if (!m) return hex;
  let [r, g, b] = [0, 2, 4].map(i => parseInt(m[1].slice(i, i + 2), 16));
  const lum = (x: number) => { const v = x / 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; };
  for (let i = 0; i < 30; i++) {
    const L = 0.2126 * lum(r) + 0.7152 * lum(g) + 0.0722 * lum(b);
    if (1.05 / (L + 0.05) >= min) break;
    [r, g, b] = [r, g, b].map(v => Math.round(v * 0.93));
  }
  return '#' + [r, g, b].map(v => v.toString(16).padStart(2, '0')).join('');
}

export function parseHexColor(color?: string): string {
  if (!color) return withWhiteTextContrast('#3B82F6');
  if (color.startsWith('#')) return withWhiteTextContrast(color);
  return withWhiteTextContrast(TAILWIND_COLOR_MAP[color] || '#3B82F6');
}

export function formatMinutes(minutes: number): string {
  if (minutes === 0) return '0m';
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  if (h === 0) return `${m}m`;
  if (m === 0) return `${h}h`;
  return `${h}h ${m}m`;
}

export { isOverdue, isDueToday } from './taskDates';

// Semantic tokens (not hex) so every status/priority renders at AA contrast in both themes (values live in globals.css).
const tint = (v: string, pct = 12) => `color-mix(in srgb, ${v} ${pct}%, transparent)`;
export const PRIORITY_CONFIG = {
  critical: { label: 'Critical', color: 'var(--c-error)',   bg: tint('var(--c-error)', 14),   textClass: 'text-red-500' },
  high:     { label: 'High',     color: 'var(--c-warning)', bg: tint('var(--c-warning)', 14), textClass: 'text-orange-500' },
  medium:   { label: 'Medium',   color: 'var(--c-info)',    bg: tint('var(--c-info)', 14),    textClass: 'text-blue-500' },
  low:      { label: 'Low',      color: 'var(--c-text-2)',  bg: tint('var(--c-text-2)', 12),  textClass: 'text-slate-400' },
};

export const STATUS_CONFIG = {
  todo:        { label: 'To Do',       color: 'var(--c-text-2)',  bg: tint('var(--c-text-2)', 10) },
  in_progress: { label: 'In Progress', color: 'var(--c-primary)', bg: tint('var(--c-primary)') },
  paused:      { label: 'Paused',      color: 'var(--c-text-2)',  bg: tint('var(--c-text-2)', 10) },
  rework:      { label: 'Rework',      color: 'var(--c-warning)', bg: tint('var(--c-warning)') },
  in_review:   { label: 'In Review',   color: 'var(--c-info)',    bg: tint('var(--c-info)') },
  blocked:     { label: 'Blocked',     color: 'var(--c-error)',   bg: tint('var(--c-error)') },
  done:        { label: 'Done',        color: 'var(--c-success)', bg: tint('var(--c-success)') },
  cancelled:   { label: 'Cancelled',   color: 'var(--c-text-3)',  bg: tint('var(--c-text-3)', 10) },
};

export function calculateTaskProgress(task: Task, allTasks: Task[]): number {
  const subtasks = allTasks.filter(t => t.parentId === task.id);
  if (subtasks.length > 0) {
    const completedSubtasks = subtasks.filter(t => t.status === 'done').length;
    return Math.round((completedSubtasks / subtasks.length) * 100);
  }
  if (task.status === 'done') return 100;
  if (!task.estimatedHours) return 0;
  return Math.min(100, Math.round((task.loggedMinutes / (task.estimatedHours * 60)) * 100));
}

export const CATEGORY_LABELS: Record<TaskCategory, string> = {
  performance_marketing: 'Performance Marketing',
  social_media: 'Social Media',
  video_editing: 'Video Editing',
  design_creative: 'Design & Creative',
  web_development: 'Web Development',
  whatsapp_automation: 'WhatsApp Automation',
  strategy: 'Strategy',
  operations: 'Operations',
  content_writing: 'Content Writing',
  seo: 'SEO',
};

export const CATEGORY_COLORS: Record<TaskCategory, string> = {
  performance_marketing: '#F97316',
  social_media: '#06B6D4',
  video_editing: '#8B5CF6',
  design_creative: '#EC4899',
  web_development: '#3B82F6',
  whatsapp_automation: '#10B981',
  strategy: '#F59E0B',
  operations: '#64748B',
  content_writing: '#A78BFA',
  seo: '#34D399',
};

export const NAV_SECTIONS = [
  { href: '/dashboard',             label: 'Command Centre',      icon: 'insights',              color: 'var(--c-primary)', section: 'dashboard' },
  { href: '/dashboard/coo',         label: 'COO Dashboard',       icon: 'admin_panel_settings',  color: 'var(--c-primary)', section: 'dashboard' },
  { href: '/dashboard/ops',         label: 'Ops Dashboard',       icon: 'grid_view',             color: 'var(--c-primary)', section: 'dashboard' },
  { href: '/dashboard/developer',   label: 'Dev Dashboard',       icon: 'terminal',              color: 'var(--c-primary)', section: 'dashboard' },
  { href: '/dashboard/designer',    label: 'Design Dashboard',    icon: 'brush',                 color: 'var(--c-primary)', section: 'dashboard' },
  { href: '/dashboard/video-editor',label: 'Video Dashboard',     icon: 'movie',                 color: 'var(--c-primary)', section: 'dashboard' },
  { href: '/dashboard/marketer',    label: 'Marketer Dashboard',  icon: 'campaign',              color: 'var(--c-primary)', section: 'dashboard' },
  { href: '/dashboard/team',        label: 'Team Dashboard',      icon: 'group',                 color: 'var(--c-primary)', section: 'dashboard' },
  { href: '/dashboard/ai-developer',label: 'AI Dev Dashboard',    icon: 'smart_toy',             color: 'var(--c-primary)', section: 'dashboard' },
  { href: '/sales',                 label: 'Sales Pipeline',      icon: 'point_of_sale',         color: 'var(--c-primary)', section: 'sales' },
  { href: '/my-workspace',   label: 'My Day',            icon: 'person',                color: 'var(--c-primary)', section: 'my-workspace' },
  { href: '/tasks',          label: 'Tasks',             icon: 'check_box',             color: 'var(--c-primary)', section: 'tasks' },
  { href: '/my-profile',     label: 'My Profile',        icon: 'person',                color: 'var(--c-primary)', section: 'my-profile' },
  { href: '/calendar', label: 'Calendar', icon: 'calendar_month', color: 'var(--c-primary)', section: 'calendar' },
  { href: '/meetings',       label: 'Meetings',          icon: 'forum',                 color: 'var(--c-primary)', section: 'meetings' },
  { href: '/clients',        label: 'Clients',           icon: 'business_center',       color: 'var(--c-primary)', section: 'clients' },
  { href: '/marketing',      label: 'Performance Marketing', icon: 'campaign',          color: 'var(--c-primary)', section: 'marketing' },
  { href: '/campaigns',      label: 'Campaigns',         icon: 'campaign',              color: 'var(--c-primary)', section: 'campaigns' },
  { href: '/ad-budget',      label: 'Ad Budget',         icon: 'account_balance',       color: 'var(--c-primary)', section: 'ad-budget' },
  { href: '/team',           label: 'Team',              icon: 'groups',                color: 'var(--c-primary)', section: 'team' },
  { href: '/delivery',       label: 'Delivery',          icon: 'workspaces',            color: 'var(--c-primary)', section: 'delivery' },
  { href: '/projects',       label: 'Projects',          icon: 'view_timeline',         color: 'var(--c-primary)', section: 'projects' },
  { href: '/development',    label: 'Development',       icon: 'terminal',              color: 'var(--c-primary)', section: 'development' },
  { href: '/team/workload',  label: 'Team Workload',     icon: 'workspaces',            color: 'var(--c-primary)', section: 'team-workload' },
  { href: '/analytics',      label: 'Analytics',         icon: 'insights',              color: 'var(--c-primary)', section: 'analytics' },
  { href: '/social',         label: 'Social',            icon: 'trending_up',           color: 'var(--c-primary)', section: 'social' },
  { href: '/credentials',    label: 'Credentials',       icon: 'key',                   color: 'var(--c-primary)', section: 'credentials' },
  { href: '/audit',          label: 'Audit Log',         icon: 'history_edu',           color: 'var(--c-primary)', section: 'audit' },
  { href: '/ai',             label: 'Invictus Cortex',   icon: 'auto_awesome',          color: 'var(--c-primary)', section: 'ai' },
  { href: '/finance',        label: 'Finance',           icon: 'account_balance',       color: 'var(--c-primary)', section: 'finance' },
  { href: '/admin',          label: 'Admin',             icon: 'admin_panel_settings',  color: 'var(--c-primary)', section: 'admin' },
];

export interface OpexExpense {
  id: string;
  category: string;
  amountINR: number;
  percentageOfRev: number;
  vsLastMonthStr: string;
  isReimbursable?: boolean;
}

export interface SaaSMetrics {
  currentMRR: number;
  targetMRR: number;
  clientsByPlan: {
    plan: string;
    price: number;
    count: number;
  }[];
  monthlyHistory: { month: string; mrr: number }[];
}

export interface ProjectionMonth {
  month: string;
  revenue: number;
  payroll: number;
  opex: number;
  pnl: number;
  cumulativePnl: number;
  isHistorical: boolean;
}

export interface SystemApproval {
  id: string; 
  status: 'pending'|'approved'|'rejected'; 
  requestedBy: string; 
  approverId: string; 
  kind: 'leave'|'expense'|'other'|'task_review'; 
  contextJson: any; 
  decidedAt?: string;
  refId?: string;
  createdAt?: string;
  decisionNote?: string;
}

export interface FunnelItem {
  id: string;
  stage: string;
  title: string;
  company: string;
  value: number;
  contactName?: string;
  lastActivity?: string;
  isStale?: boolean;
}
export interface ExpenseClaim {
  id: string; title: string; amount: number; status: 'pending'|'approved'|'rejected';
}
export interface JobPosting {
  id: string; title: string;
}
export interface Candidate {
  id: string; name: string;
}
export interface Timesheet {
  id: string;
}

/** May this person approve the task, ask for corrections or complete it? One rule: lib/taskRights.ts, which mirrors the server. */
export function canApproveOrCompleteTask(state: { teamMembers: TeamMember[] }, task: Task | null | undefined, userId: string | null | undefined): boolean {
  return !!task && !!userId && taskRights({ teamMembers: state.teamMembers, currentUserId: userId }, task).accept;
}


// Work can only be allocated to active employees. Disabled / invited people stay in the roster so history keeps their names.
export const isAssignable = (m: { accountStatus?: string }) => !m.accountStatus || m.accountStatus === 'active';
