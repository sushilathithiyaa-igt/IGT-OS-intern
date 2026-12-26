/* eslint-disable @typescript-eslint/no-explicit-any */

// ─────────────────────────────────────────────────────────────
// DASHBOARD SEED DATA — Attendance, Ad Accounts, GitHub, Leads,
// Campaigns, Meetings. All mock data for dashboard display.
// ─────────────────────────────────────────────────────────────

// ── INTERFACES ──────────────────────────────────────────────

export interface AttendanceBreak {
  id: string;
  breakStart: string;
  breakEnd?: string | null;
}

export interface AttendanceLog {
  id?: string;
  userId: string;
  date: string;          // YYYY-MM-DD
  clockIn: string | null; // HH:MM IST
  clockOut: string | null;
  totalMinutes: number;
  status?: 'present' | 'absent' | 'half_day' | 'late' | 'leave' | 'holiday' | 'weekend' | 'auto_closed';
  lateReturn?: boolean;   // true if this session's clock-in came >60min after the previous session's clock-out
  breaks?: AttendanceBreak[];
  isOnBreak?: boolean;
}

export interface AdAccountBalance {
  id: string;
  clientId: string;
  platform: 'google' | 'meta';
  accountId: string;
  accountName: string;
  allocatedINR: number;
  balanceINR: number;
  dailySpendINR: number;
  daysRemaining: number;
  lastSynced: string;
  payer: 'client' | 'invictus';
}

export interface GitHubDevActivity {
  userId: string;
  commitsThisWeek: number;
  lastCommitAt: string;   // ISO timestamp or relative like "2h ago"
  openPRs: number;
  mergedPRsThisWeek: number;
  blockedTasks: number;
}

export interface GitHubRepo {
  name: string;
  clientId: string | null;
  commitsThisWeek: number;
  lastPushed: string;
  contributors: string[];
  status: 'active' | 'stalled' | 'completed';
}

export interface Lead {
  id: string;
  name: string; // Used as Company
  contactPerson: string;
  industry: string;
  stage: 'discovery' | 'proposal' | 'revision' | 'closing' | 'won' | 'lost' | 'paused';
  monthlyValueINR: number;
  lastContactDate: string;
  nextFollowUp: string | null;
  servicesNeeded?: string[];
  smmDeliverables?: string;
  brandBrief?: {
    goal?: string;
    expectation?: string;
    location?: string;
    category?: string;
    retainer?: number;
    adBudget?: number;
  };
  priceQuoted?: number;
  proposalDiscussed?: boolean;
  lostReason?: string;
  source: string;
  assignedTo: string;
  score: number;
  stageHistory: { stage: string; date: string }[];
}

export interface CampaignLog {
  clientId: string;
  clientName: string;
  channels: string[];
  weekLeads: number;
  cpl: number;
  status: 'good' | 'ok' | 'high' | 'new';
  servicesNeeded?: string[]; // 'smm', 'performance_marketing', 'website', 'whatsnexus'
  smmDeliverables?: string;
  brandBrief?: {
    goal: string;
    expectation: string;
    location: string;
    category: string;
    retainer: number;
    adBudget: number;
  };
  priceQuoted?: number;
  proposalDiscussed?: boolean;
}

export interface MeetingEvent {
  id: string;
  title: string;
  clientId: string | null;
  time: string;          // HH:MM AM/PM
  duration: number;      // minutes
  attendee: string;
  meetLink: string | null;
  prepNotes: string;
  speakerAnalytics?: { userId: string; percentage: number }[];
  summaryVisualized?: boolean;
}

export interface GitHubCommit {
  id: string;
  userId: string;
  // Raw GitHub author username straight from the commit — kept even when userId can't be
  // resolved to an employee (e.g. an org-level account like "contact-igt" used for merges),
  // so the UI can still show something meaningful instead of a blank "??" row.
  authorName?: string | null;
  repo: string;
  clientId: string | null;
  taskId: string | null;
  message: string;
  additions: number;
  deletions: number;
  timestamp: string; // ISO date
  isLive?: boolean;
}

export interface AdRechargeEvent {
  id: string;
  date: string; // ISO date
  clientId: string;
  platform: 'google' | 'meta' | 'youtube';
  amountINR: number;
  recharger: 'client' | 'invictus';
  method: 'auto' | 'manual';
  loggedBy?: string;
}

export interface DevProject {
  id: string;
  repoName: string;
  clientId: string | null;
  name: string;
  commitsThisWeek: number;
  developers: string[]; // user IDs
  status: 'active' | 'at_risk' | 'handover' | 'completed';
  openPRs: number;
  openIssues: number;
  lastPush: string;
  isInternal: boolean;
  progressPercent?: number;
  estCompletion?: string;
  openTaskIds?: string[];
  alertMessage?: string;
}

export interface SocialAccount {
  id: string;
  clientId: string | null;
  platform: 'instagram' | 'youtube';
  label: string;
  lastSyncedAt: string | null;
  lastUpdated: string | null;
  followers: number | null;
  followersChange: string | null;
  followersGrowth30d: number | null;
  reach: number | null;
  reachChange: string | null;
  views: number | null;
  viewsChange: string | null;
  watchTimeHours: number | null;
  engagementRate: number | null;
  sinceLastSync: {
    followers: number;
    reachPct: string | null;
    viewsPct: string | null;
    engagementRateDelta: string | null;
  } | null;
  latestPosts: { title: string; publishedAt: string; views: number; comments?: number; likes?: number; url: string }[];
}

// ── SEED: ATTENDANCE (today = Jul 12 2026) ──────────────────


// ── SEED: AD ACCOUNT BALANCES ───────────────────────────────


// ── SEED: GITHUB ACTIVITY ───────────────────────────────────



// ── SEED: LEADS / SALES PIPELINE ────────────────────────────


// ── SEED: CAMPAIGN WEEKLY LOGS ──────────────────────────────


// ── SEED: TODAY'S MEETINGS ──────────────────────────────────


// ── RE-EXPORT ORIGINAL STUBS (backward compat) ─────────────



