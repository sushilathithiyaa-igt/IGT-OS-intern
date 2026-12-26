// @ts-nocheck
'use client';

import React, { createContext, useContext, useReducer, useEffect, useRef, useCallback, useState } from 'react';
import { useAuth } from './AuthContext';
import { useConfirm } from './ConfirmContext';
import {
  Task, Client, TeamMember, AuditEntry, TaskApproval, ClientCredential, SocialMetric, Notification, TimeEntry,
  isOverdue, isDueToday, parseHexColor,
  type AttendanceLog, type AdAccountBalance, type GitHubDevActivity, type GitHubRepo,
  type CampaignLog, type MeetingEvent,
  type PaymentRecord, type Campaign, type CampaignWeeklyLog2,
  type OpexExpense, type SaaSMetrics, type ProjectionMonth,
  type GitHubCommit, type AdRechargeEvent, type DevProject, type SocialAccount,
  SystemApproval, ExpenseClaim, JobPosting, Candidate, Timesheet
} from '@/lib/data';

import type { ReasonStatus } from '@/lib/taskRights';
import StopTimerModal from '@/components/tasks/StopTimerModal';

// ─────────────────────────────────────────────────────────────
// TYPES
// ─────────────────────────────────────────────────────────────
export interface ActiveTimer {
  taskId: string;
  userId: string;
  startedAt: number; // Date.now()
  accumulated: number; // previously accumulated minutes
}

export interface AppState {
  tasks: Task[];
  clients: Client[];
  teamMembers: TeamMember[];
  credentials: ClientCredential[];
  socialMetrics: SocialMetric[];
  socialAccounts: SocialAccount[];
  activeTimers: ActiveTimer[];
  auditLog: AuditEntry[];
  currentUserId: string;
  tickCount: number; // increments every second to trigger re-renders
  notifications: Notification[];
  timeEntries: TimeEntry[];
  meetingNotes: any[];
  leaveRequests: any[];
  campaignWeeklyLogs: CampaignLog[];
  attendanceLogs: AttendanceLog[];
  adAccountBalances: AdAccountBalance[];
  githubActivity: GitHubDevActivity[];
  githubRepos: GitHubRepo[];
  payments: PaymentRecord[];
  meetings: MeetingEvent[];
  approvals: SystemApproval[];
  expenseClaims: ExpenseClaim[];
  jobPostings: JobPosting[];
  candidates: Candidate[];
  timesheets: Timesheet[];
  campaigns: Campaign[];
  campaignLogs2: CampaignWeeklyLog2[];
  opexExpenses: OpexExpense[];
  saasMetrics: SaaSMetrics;
  projections: ProjectionMonth[];
  leaveLedger: any[];
  googleEvents: any[];
  isGoogleConnected: boolean;
  googleAccessToken?: string;
  stateVersion: number;
  githubCommits: GitHubCommit[];
  adRecharges: AdRechargeEvent[];
  devProjects: DevProject[];
  screenShareMode: boolean;
  isGlobalLoading: boolean;
  globalError: string | null;
}

type AppAction =
  | { type: 'PUT_TASK'; payload: Task }
  | { type: 'UPDATE_TASK'; payload: { id: string; updates: Partial<Task> } }
  | { type: 'DELETE_TASK'; payload: { id: string } }
  | { type: 'SET_TIMER'; payload: { taskId: string; userId?: string; running: boolean } }
  | { type: 'TICK' }
  | { type: 'ADD_AUDIT'; payload: AuditEntry }
  | { type: 'ADD_MEETING_NOTE'; payload: any }
  | { type: 'ADD_TEAM_MEMBER'; payload: Omit<TeamMember, 'id'> }
  | { type: 'ADD_CLIENT'; payload: Client }
  | { type: 'UPDATE_TEAM_MEMBER'; payload: { id: string; updates: Partial<TeamMember> } }
  | { type: 'HYDRATE_STATE'; payload: AppState }
  | { type: 'CREATE_NOTIFICATION'; payload: Omit<Notification, 'id' | 'createdAt' | 'read'> }
  | { type: 'MARK_ALL_NOTIFICATIONS_READ'; payload: { userId: string } }
  | { type: 'MARK_NOTIFICATION_READ'; payload: { id: string } }
  | { type: 'CLEAR_ALL_NOTIFICATIONS'; payload: { userId: string } }
  | { type: 'SET_CURRENT_USER'; payload: { userId: string } }
  | { type: 'SET_SCREEN_SHARE_MODE'; payload: boolean }
  | { type: 'SET_LOADING'; payload: boolean }
  | { type: 'SET_GOOGLE_EVENTS'; payload: { events: any[], connected?: boolean } }
  | { type: 'SET_ERROR'; payload: string | null }
  | { type: 'CLOCK_IN'; payload: { userId: string; date: string; time: string; isLate?: boolean } }
  | { type: 'CLOCK_OUT'; payload: { userId: string; date: string; time: string } }
  | { type: 'START_BREAK'; payload: { userId: string; date: string; time: string } }
  | { type: 'END_BREAK'; payload: { userId: string; date: string; time: string } };

// ─────────────────────────────────────────────────────────────
// INITIAL STATE
// ─────────────────────────────────────────────────────────────
const initialState: AppState = {
  tasks: [],
  clients: [], // hydrated from the database (GET /api/clients) - never the mock roster
  teamMembers: [], // hydrated from the database (GET /api/users)
  credentials: [],
  socialMetrics: [],
  socialAccounts: [],
  activeTimers: [],
  auditLog: [],
  currentUserId: 'u1',
  tickCount: 0,
  notifications: [],
  timeEntries: [],
  meetingNotes: [],
  leaveRequests: [],
  campaignWeeklyLogs: [],
  attendanceLogs: [],
  adAccountBalances: [],
  githubActivity: [],
  githubRepos: [],
  payments: [],
  meetings: [],
  campaigns: [], // fetched
  campaignLogs2: [],
  opexExpenses: [],
  saasMetrics: { currentMRR: 0, targetMRR: 0, clientsByPlan: [], monthlyHistory: [] },
  projections: [],
  leaveLedger: [],
  googleEvents: [],
  isGoogleConnected: false,
  stateVersion: 12,
  githubCommits: [],
  adRecharges: [],
  devProjects: [],
  screenShareMode: false,
  approvals: [],
  expenseClaims: [],
  jobPostings: [],
  candidates: [],
  timesheets: [],
  isGlobalLoading: false,
  globalError: null,
};

// ─────────────────────────────────────────────────────────────
// HELPERS
// ─────────────────────────────────────────────────────────────
function makeAuditId() { return `AUD-${crypto.randomUUID().slice(0, 8).toUpperCase()}`; }


function addAudit(log: AuditEntry[], entry: Omit<AuditEntry, 'id' | 'timestamp'>): AuditEntry[] {
  return [
    { id: makeAuditId(), timestamp: new Date().toISOString(), ...entry },
    ...log,
  ];
}

function getActorName(state: AppState, actorId: string): string {
  return state.teamMembers.find(m => m.id === actorId)?.name ?? 'Unknown';
}

function getClientName(state: AppState, clientId: string): string {
  return state.clients.find(c => c.id === clientId)?.name ?? '—';
}

// ─────────────────────────────────────────────────────────────
// REDUCER
// ─────────────────────────────────────────────────────────────
function appReducer(state: AppState, action: AppAction): AppState {
  switch (action.type) {

    case 'SET_CURRENT_USER': {
      return { ...state, currentUserId: action.payload.userId };
    }

    // Task records are only ever written here from what the server returned (or an edit that is undone if the server refuses it).
    // The server owns the history, notifications and timers of a task; nothing is made up locally.
    case 'PUT_TASK':
      return { ...state, tasks: [action.payload, ...state.tasks.filter(t => t.id !== action.payload.id)] };

    case 'UPDATE_TASK':
      return { ...state, tasks: state.tasks.map(t => t.id === action.payload.id ? { ...t, ...action.payload.updates } : t) };

    case 'DELETE_TASK':
      return { ...state, tasks: state.tasks.filter(t => t.id !== action.payload.id), activeTimers: state.activeTimers.filter(t => t.taskId !== action.payload.id) };

    case 'SET_TIMER': {
      const { taskId, userId, running } = action.payload;
      const others = state.activeTimers.filter(t => t.taskId !== taskId || (userId && t.userId !== userId));
      return { ...state, activeTimers: running && userId ? [...others, { taskId, userId, startedAt: Date.now(), accumulated: 0 }] : others };
    }

    case 'ADD_AUDIT': {
      return { ...state, auditLog: [action.payload, ...state.auditLog] };
    }

    case 'ADD_MEETING_NOTE': {
      // Re-analyzing the same calendar event upserts the same backend row (same id) — replace
      // the existing entry in place instead of prepending a duplicate.
      const existingIdx = state.meetingNotes.findIndex((n: any) => n.id === action.payload.id);
      if (existingIdx !== -1) {
        const updated = [...state.meetingNotes];
        updated[existingIdx] = action.payload;
        return { ...state, meetingNotes: updated };
      }
      return { ...state, meetingNotes: [action.payload, ...state.meetingNotes] };
    }


    case 'ADD_CLIENT': {
      return { ...state, clients: [...state.clients, action.payload] };
    }

    case 'ADD_TEAM_MEMBER': {
      const newMember: TeamMember = {
        ...action.payload,
        id: `u${crypto.randomUUID().slice(0, 8)}`,
      };
      return { ...state, teamMembers: [...state.teamMembers, newMember] };
    }

    case 'UPDATE_TEAM_MEMBER': {
      const updatedMembers = state.teamMembers.map(m =>
        m.id === action.payload.id ? { ...m, ...action.payload.updates } : m
      );
      if (typeof window !== 'undefined' && action.payload.updates.color) {
        try {
          const stored = localStorage.getItem('igt_team_member_colors');
          const map = stored ? JSON.parse(stored) : {};
          map[action.payload.id] = action.payload.updates.color;
          const target = state.teamMembers.find(m => m.id === action.payload.id);
          if (target?.email) map[target.email.toLowerCase()] = action.payload.updates.color;
          localStorage.setItem('igt_team_member_colors', JSON.stringify(map));
        } catch (e) {}
      }
      return {
        ...state,
        teamMembers: updatedMembers,
      };
    }

    case 'TICK': {
      return state; // Deprecated. No longer re-renders the whole app.
    }
    
    
        case 'SET_LOADING':
      return { ...state, isGlobalLoading: action.payload };
    case 'SET_ERROR':
      return { ...state, globalError: action.payload, isGlobalLoading: false };
    case 'SET_SCREEN_SHARE_MODE':
      return { ...state, screenShareMode: action.payload };
    case 'CREATE_NOTIFICATION':
      return { ...state, notifications: [ { id: `NOTIF-${crypto.randomUUID().slice(0, 8)}`, createdAt: new Date().toISOString(), read: false, ...action.payload }, ...state.notifications ] };
    case 'MARK_NOTIFICATION_READ':
      return { ...state, notifications: state.notifications.map(n => n.id === action.payload.id ? { ...n, read: true } : n) };
    case 'MARK_ALL_NOTIFICATIONS_READ':
      return {
        ...state,
        notifications: state.notifications.map(n => n.userId === action.payload.userId ? { ...n, read: true } : n)
      };

    case 'CLEAR_ALL_NOTIFICATIONS':
      return {
        ...state,
        notifications: state.notifications.filter(n => n.userId !== action.payload.userId)
      };

    case 'HYDRATE_STATE': {
      const payloadTasks = Array.isArray(action.payload.tasks) ? action.payload.tasks.map((t: any) => ({ ...t, assignedTo: t.assignedTo || [] })) : undefined;
      const payloadToMerge: any = { ...action.payload };
      if (payloadTasks) {
        payloadToMerge.tasks = payloadTasks;
      } else if (action.payload.tasks && !Array.isArray(action.payload.tasks)) {
        delete payloadToMerge.tasks;
      }
      if (action.payload.teamMembers && !Array.isArray(action.payload.teamMembers)) delete payloadToMerge.teamMembers;
      if (action.payload.clients && !Array.isArray(action.payload.clients)) delete payloadToMerge.clients;
      if (action.payload.campaigns && !Array.isArray(action.payload.campaigns)) delete payloadToMerge.campaigns;
      
      const migratedState = { ...state, ...payloadToMerge };
      if (!migratedState.stateVersion || migratedState.stateVersion < 12) {
        migratedState.stateVersion = 12;
        migratedState.teamMembers = initialState.teamMembers;
        // IMPORTANT: wipe all seed/dummy data so app starts clean
        migratedState.tasks = [];
        migratedState.timeEntries = [];
        migratedState.auditLog = [];
        migratedState.attendanceLogs = []; // clear old corrupted attendance data
        migratedState.adAccountBalances = initialState.adAccountBalances;
        migratedState.githubActivity = initialState.githubActivity;
        migratedState.githubRepos = initialState.githubRepos;
        migratedState.payments = initialState.payments;
        migratedState.meetings = initialState.meetings;
        migratedState.campaignWeeklyLogs = initialState.campaignWeeklyLogs;
        migratedState.campaignLogs2 = initialState.campaignLogs2;
        migratedState.opexExpenses = initialState.opexExpenses;
        migratedState.saasMetrics = initialState.saasMetrics;
        migratedState.projections = initialState.projections;
        migratedState.leaveLedger = initialState.leaveLedger;
        migratedState.googleEvents = initialState.googleEvents;
        migratedState.isGoogleConnected = initialState.isGoogleConnected;
        migratedState.githubCommits = initialState.githubCommits;
        migratedState.adRecharges = initialState.adRecharges;
        migratedState.devProjects = initialState.devProjects;

        // Add synthetic time entries for tasks
        const synthEntries: TimeEntry[] = [];
        migratedState.tasks = migratedState.tasks.map((t: Task) => {
          const mt = { ...t };
          if (mt.loggedMinutes > 0) {
            synthEntries.push({
              id: crypto.randomUUID(), taskId: mt.id, userId: mt.assignedTo[0] || mt.createdBy,
              startedAt: mt.updatedAt, endedAt: mt.updatedAt, minutes: mt.loggedMinutes, source: 'manual', migrated: true
            });
          }
          if (mt.status === 'done' && !mt.completedAt) mt.completedAt = mt.updatedAt;
          return mt;
        });
        migratedState.timeEntries = synthEntries;
        migratedState.notifications = [];
      }
      return { 
        ...initialState, 
        ...migratedState,
        tasks: migratedState.tasks || initialState.tasks,
        clients: action.payload.clients || initialState.clients,
        teamMembers: migratedState.teamMembers || initialState.teamMembers,
        activeTimers: action.payload.activeTimers || initialState.activeTimers,
        auditLog: action.payload.auditLog || initialState.auditLog,
        meetingNotes: action.payload.meetingNotes || initialState.meetingNotes,
        credentials: action.payload.credentials || initialState.credentials,
        socialMetrics: action.payload.socialMetrics || initialState.socialMetrics,
        githubCommits: action.payload.githubCommits || initialState.githubCommits,
        adRecharges: action.payload.adRecharges || initialState.adRecharges,
        devProjects: action.payload.devProjects || initialState.devProjects
      };
    }

    case 'CLOCK_IN': {
      const { userId, date, time, isLate } = action.payload;
      const actor = getActorName(state, userId);
      const newAttendanceLogs = [...state.attendanceLogs];
      const todaysLogs = newAttendanceLogs.filter(l => l.userId === userId && l.date === date);
      const openSession = todaysLogs.find(l => !l.clockOut);
      if (!openSession) {
        // Most recent closed session today (if any) — used to flag a late return from a break.
        const lastClosed = [...todaysLogs].sort((a, b) => new Date(b.clockIn!).getTime() - new Date(a.clockIn!).getTime())[0];
        const lateReturn = !!lastClosed?.clockOut && (new Date(time).getTime() - new Date(lastClosed.clockOut).getTime()) / 60000 > 60;
        newAttendanceLogs.push({ userId, date, clockIn: time, clockOut: null, totalMinutes: 0, status: isLate ? 'late' : 'present', lateReturn });
      }
      return {
        ...state,
        attendanceLogs: newAttendanceLogs,
        auditLog: addAudit(state.auditLog, { actor, actorId: userId, action: 'clock_in', entity: 'Attendance', entityRef: date, clientName: '—', meta: 'User clocked in' })
      };
    }

    case 'CLOCK_OUT': {
      const { userId, date, time } = action.payload;
      const actor = getActorName(state, userId);
      const newAttendanceLogs = state.attendanceLogs.map(l => {
        if (l.userId === userId && l.date === date && !l.clockOut) {
          const breaks = (l.breaks || []).map(b => !b.breakEnd ? { ...b, breakEnd: time } : b);
          return { ...l, clockOut: time, breaks, isOnBreak: false };
        }
        return l;
      });

      const h = new Date(time).getHours();
      const newNotifications = [...state.notifications];
      if (h >= 9 && h < 18) {
        newNotifications.push({ id: `NOTIF-${crypto.randomUUID().slice(0, 8)}`, userId, actorId: 'system', type: 'status_change', taskId: 'system', message: 'Warning: You have been clocked out before 6 PM. A Google Chat notification has been sent.', read: false, createdAt: new Date().toISOString() });
      }

      return {
        ...state,
        attendanceLogs: newAttendanceLogs,
        notifications: newNotifications,
        auditLog: addAudit(state.auditLog, { actor, actorId: userId, action: 'clock_out', entity: 'Attendance', entityRef: date, clientName: '—', meta: 'User clocked out' })
      };
    }

    case 'START_BREAK': {
      const { userId, date, time } = action.payload;
      const newAttendanceLogs = state.attendanceLogs.map(l => {
        if (l.userId === userId && l.date === date && !l.clockOut) {
          const breaks = l.breaks ? [...l.breaks] : [];
          breaks.push({ id: `break-${Date.now()}`, breakStart: time, breakEnd: null });
          return { ...l, breaks, isOnBreak: true };
        }
        return l;
      });
      return {
        ...state,
        attendanceLogs: newAttendanceLogs
      };
    }

    case 'END_BREAK': {
      const { userId, date, time } = action.payload;
      const newAttendanceLogs = state.attendanceLogs.map(l => {
        if (l.userId === userId && l.date === date && !l.clockOut) {
          const breaks = (l.breaks || []).map(b => !b.breakEnd ? { ...b, breakEnd: time } : b);
          return { ...l, breaks, isOnBreak: false };
        }
        return l;
      });
      return {
        ...state,
        attendanceLogs: newAttendanceLogs
      };
    }

    // Was previously undispatched entirely — declared in the action union and dispatched
    // from the Calendar page, but with no matching case here it silently fell through to
    // `default` and never actually updated state, so real events could never render.
    case 'SET_GOOGLE_EVENTS': {
      return {
        ...state,
        googleEvents: action.payload.events,
        isGoogleConnected: action.payload.connected !== undefined ? action.payload.connected : state.isGoogleConnected,
      };
    }

    default:
      return state;
  }
}

// ─────────────────────────────────────────────────────────────
// CONTEXT
// ─────────────────────────────────────────────────────────────
interface AppContextValue {
  state: AppState;
  dispatch: React.Dispatch<AppAction>;
  // Convenience computed
  activeTasks: Task[];
  overdueTasks: Task[];
  todayTasks: Task[];
  getTimerElapsed: (taskId: string) => number; // seconds
  getTaskLoggedMinutes: (taskId: string) => number;
  isTimerRunning: (taskId: string) => boolean;
  startTimer: (taskId: string) => Promise<boolean>;
  stopTimer: (taskId: string) => Promise<boolean>; // Immediate stop
  requestStopTimer: (taskId: string, targetStatus?: ReasonStatus) => void; // Opens the reason dialog
  showNotice: (message: string) => void;
  /** Resolves to true only once the server has saved it. */
  setTaskStatus: (taskId: string, status: Task['status'], note?: string) => Promise<boolean>;
  createTask: (data: Omit<Task, 'id' | 'createdAt' | 'updatedAt' | 'loggedMinutes'> & { id?: string }) => Promise<string | null>;
  createLoopTask: (data: {
    title: string; description?: string; clientId: string; category: Task['category'];
    priority: Task['priority']; assignedTo: string[]; frequency: 'daily' | 'every_15_days' | 'monthly'; startsOn?: string;
  }) => Promise<{ firstOccurrenceId: string | null; error?: string }>;
  // Uploads a real file and attaches it to a task. Returns an error string on failure so the
  // caller can surface it (e.g. the 10 MB size cap) rather than failing silently.
  uploadTaskFile: (taskId: string, file: File) => Promise<{ error?: string }>;
  deleteTaskAsset: (assetId: string) => Promise<boolean>;
  taskAssetDownloadUrl: (assetId: string) => string;
  updateTask: (id: string, updates: Partial<Task>) => Promise<boolean>;
  deleteTask: (id: string) => Promise<boolean>;
  createClient: (name: string, shortCode: string) => Promise<{ id: string } | { error: string }>;
  addTeamMember: (data: Omit<TeamMember, 'id'>) => void;
  updateTeamMember: (id: string, updates: Partial<TeamMember>) => void;
  setCurrentUser: (userId: string) => void;
  logManualTime: (taskId: string, minutes: number, note: string) => Promise<'logged' | 'pending' | null>;
  decideApproval: (approvalId: string, status: 'approved' | 'rejected', note?: string) => Promise<boolean>;
  addReviewComment: (taskId: string, text: string) => Promise<boolean>;
  setScreenShareMode: (active: boolean) => void;
  reloadData: () => Promise<void> | void;
  clockIn: () => Promise<void>;
  clockOut: () => Promise<void>;
  startBreak: () => Promise<void>;
  endBreak: () => Promise<void>;
  // Attendance rows are keyed by the real backend user id, not the mock id most components
  // use everywhere else — this looks up a mock team member's real id for matching against them.
  getRealUserId: (mockId: string) => string | undefined;
}

const AppContext = createContext<AppContextValue | null>(null);

// ─────────────────────────────────────────────────────────────
// PROVIDER
// ─────────────────────────────────────────────────────────────
export function AppProvider({ children }: { children: React.ReactNode }) {
  const { logout, user } = useAuth();
  const confirm = useConfirm();
  const apiBaseUrl = process.env.NEXT_PUBLIC_API_URL || 'http://localhost:4000';

  const [state, dispatch] = useReducer(appReducer, initialState);
  const prevUserRef = useRef<string | undefined>(user?.id);
  const stateRef = useRef(state);
  const userRef = useRef(user);
  // Refs are synced after commit (never during render); handlers/timers read them fresh without `state`/`user` in every dep array.
  useEffect(() => { stateRef.current = state; userRef.current = user; });

  // Client ids are the database ids (clients are hydrated from GET /api/clients). These maps are kept as identity
  // maps so older call sites (createTask etc.) keep working; an id missing from them means 'not in the database'.
  const clientIdMapRef = useRef<{ toDb: Record<string, string>; toMock: Record<string, string> }>({ toDb: {}, toMock: {} });
  // Tracks the newest audit entry id already persisted to the backend, so the sync effect
  // below only POSTs genuinely new entries (not ones just hydrated from the server).
  const lastSyncedAuditIdRef = useRef<string | null>(null);

  useEffect(() => {
    // Signing in starts the working day. The server decides the day (India) and ignores a second clock-in.
    if (user?.id && user.id !== prevUserRef.current) {
      dispatch({ type: 'SET_CURRENT_USER', payload: { userId: user.id } });
      fetch(`${apiBaseUrl}/api/attendance/clock-in`, { method: 'POST', credentials: 'include' })
        .then(r => r.text()) // read the answer, or the browser keeps the request open for as long as the page is
        .catch(err => console.error('Error syncing clock-in:', err));
    }
    prevUserRef.current = user?.id;
  }, [user?.id, apiBaseUrl]);

  const fetchData = useCallback(async () => {
    if (!user) return;
    try {
      const baseUrl = process.env.NEXT_PUBLIC_API_URL || 'http://localhost:4000';
      const opts: RequestInit = { credentials: 'include' };

      // Don't call endpoints this role is known to be forbidden from (the server still enforces it): avoids a
      // wall of expected 403s per page load. Mirrors backend gates: github/social = admin/ops or a page grant; audit = admin/ops.
      const isStaff = ['admin', 'ops', 'super_admin'].includes(user.role);
      const granted = (page: string) => (user.grantedPages || []).some(p => p === page || page.startsWith(`${p}/`));
      const fetchIf = (allowed: boolean, url: string, emptyBody: string) =>
        allowed ? fetch(url, opts) : Promise.resolve(new Response(emptyBody, { status: 200 }));

      const [usersRes, clientsRes, tasksRes, notificationsRes, attendanceRes, githubRes, socialRes, activeTimersRes, auditLogRes, meetingsRes] = await Promise.all([
        fetch(`${baseUrl}/api/users`, opts),
        fetch(`${baseUrl}/api/clients`, opts),
        fetch(`${baseUrl}/api/tasks`, opts),
        fetch(`${baseUrl}/api/notifications`, opts),
        fetch(`${baseUrl}/api/attendance`, opts),
        fetchIf(isStaff || granted('/development'), `${baseUrl}/api/github/live`, '{}'),
        fetchIf(isStaff || granted('/social'), `${baseUrl}/api/social/accounts`, '{}'),
        fetch(`${baseUrl}/api/time-logs?active=true`, opts),
        fetchIf(isStaff, `${baseUrl}/api/audit-log`, '[]'),
        fetch(`${baseUrl}/api/meetings`, opts),
      ]);

      // A 401 from ANY endpoint means the session has expired — log out consistently
      // instead of only checking users/tasks, which used to leave the other endpoints
      // (attendance, github, social, timers) failing silently with no explanation.
      const allResponses = [usersRes, clientsRes, tasksRes, notificationsRes, attendanceRes, githubRes, socialRes, activeTimersRes, auditLogRes, meetingsRes];
      if (allResponses.some(res => res.status === 401)) {
        logout('session_ended'); // revoked / expired server-side: the login page explains why
        return;
      }

      const dbUsers = usersRes.ok ? await usersRes.json() : [];
      const dbClients = clientsRes.ok ? await clientsRes.json() : [];
      const dbTasks = tasksRes.ok ? await tasksRes.json() : [];
      const dbNotifications = notificationsRes.ok ? await notificationsRes.json() : [];
      const dbAttendance = attendanceRes.ok ? await attendanceRes.json() : [];
      const dbGithub = githubRes.ok ? await githubRes.json() : {};
      const dbSocial = socialRes.ok ? await socialRes.json() : {};
      const dbActiveTimers = activeTimersRes.ok ? await activeTimersRes.json() : [];
      const dbAuditLog = auditLogRes.ok ? await auditLogRes.json() : [];
      const dbMeetings = meetingsRes.ok ? await meetingsRes.json() : [];
      const updatedTeamMembers = dbUsers.map((dbUser: any) => {
        const getInitials = (name: string) => {
          return (name || '').split(' ').map(n => n[0] || '').join('').toUpperCase().slice(0, 2);
        };

        const getRoleTag = (dept: string, role: string) => {
          const d = dept?.toLowerCase() || '';
          if (d.includes('social')) return 'team';
          if (d.includes('develop')) return 'developer';
          if (d.includes('design')) return 'designer';
          if (d.includes('video')) return 'video_editor';
          if (d.includes('marketing')) return 'performance_marketer';
          if (d.includes('sales')) return 'sales';
          if (d === 'finance' || d === 'hr') return d;
          if (d.includes('operations') || role === 'ops') return 'ops';
          return 'team';
        };

        const getDeptName = (dept: string) => {
          const d = dept?.toLowerCase() || '';
          if (d === 'bd') return 'Business Development';
          if (d === 'operations') return 'Operations';
          if (d === 'design') return 'Design';
          if (d === 'development') return 'Development';
          if (d === 'video') return 'Video';
          if (d === 'performance_marketing') return 'Performance Marketing';
          if (d === 'sales') return 'Sales';
          if (d === 'finance') return 'Finance';
          if (d === 'hr') return 'HR';
          if (d === 'social_media') return 'Social Media';
          return dept || 'Other';
        };

        const colors = [
          '#3B82F6', '#10B981', '#F97316', '#EC4899', '#F43F5E',
          '#14B8A6', '#8B5CF6', '#6366F1', '#06B6D4', '#0EA5E9',
          '#D946EF', '#F59E0B', '#84CC16', '#64748B'
        ];
        const hash = (dbUser.email || '').split('').reduce((acc: number, char: string) => acc + char.charCodeAt(0), 0);
        const defaultColor = colors[hash % colors.length];

        return {
          id: dbUser.id,
          name: dbUser.name,
          email: dbUser.email,
          role: dbUser.role,
          department: getDeptName(dbUser.department),
          departmentKey: dbUser.department || undefined,
          accountStatus: dbUser.accountStatus || undefined,
          initials: getInitials(dbUser.name),
          hoursThisWeek: 0,
          weeklyTarget: 40,
          color: parseHexColor(dbUser.color || savedColors[dbUser.id] || (dbUser.email && savedColors[dbUser.email.toLowerCase()]) || defaultColor),
          permissions: (dbUser.role === 'admin' || dbUser.role === 'super_admin') ? ['all'] : dbUser.role === 'ops' ? ['manage_ops'] : [],
          monthlySalaryINR: 0,
          roleTag: getRoleTag(dbUser.department, dbUser.role),
          mustChangePassword: dbUser.must_change_password,
          avatarUrl: dbUser.avatar_url,
          employeeId: dbUser.employee_id || undefined,
          title: dbUser.title || undefined,
          isHeadOfDepartment: !!dbUser.is_head_of_department,
        };
      });

      // Clients come from the database; the DB id IS the client id everywhere (no mock-id translation layer).
      const CLIENT_COLORS = ['#2AB182', '#6366F1', '#F59E0B', '#EC4899', '#14B8A6', '#8B5CF6', '#F97316', '#0EA5E9'];
      const translatedClients: Client[] = dbClients.map((c: any, i: number) => ({
        id: c.id,
        code: (c.short_code || c.shortCode || '').toUpperCase(),
        name: c.name,
        category: c.category || 'other',
        monthlyRetainerINR: Number(c.monthly_retainer_inr || 0), // 0 for roles the API withholds commercials from
        agencyFeeINR: 0,
        contractStatus: c.contract_status || 'active',
        primaryContact: c.primary_contact_name || '',
        notes: c.notes || '',
        budgetUtilization: 0,
        color: c.color_hex || CLIENT_COLORS[i % CLIENT_COLORS.length],
        engagementStatus: c.engagement_status ?? null,
        services: c.services || undefined,
        serviceScopeReview: !!c.service_scope_review_required,
        assignmentReview: !!c.assignment_review_required,
        engagementNote: c.engagement_note || undefined,
        sourceReference: c.source_reference || undefined,
        dataSource: c.data_source || undefined,
        engagementConfirmedOn: c.engagement_confirmed_on ? String(c.engagement_confirmed_on).slice(0, 10) : undefined,
        isTestFixture: !!c.is_test_fixture,
        archivedAt: c.archived_at ?? null,
      }));
      const toDbClient: Record<string, string> = {};
      const toMockClient: Record<string, string> = {};
      for (const c of translatedClients) { toDbClient[c.id] = c.id; toMockClient[c.id] = c.id; }
      clientIdMapRef.current = { toDb: toDbClient, toMock: toMockClient };

      const translatedTasks = dbTasks.map((t: any) => ({
        ...t,
        type: t.type || 'task',
        assignedTo: t.assignedTo || [],
        createdBy: t.createdBy,
        clientId: toMockClient[t.clientId] || t.clientId,
        tags: t.tags || [],
        loggedMinutes: t.loggedMinutes || 0,
      }));

      const translatedNotifications = dbNotifications.map((n: any) => ({
        ...n,
        userId: n.userId,
        actorId: n.actorId,
      }));

      // NOTE: unlike tasks/notifications, attendance userId is intentionally left as the
      // real backend UUID, not translated through toMockUser — the existing local
      // CLOCK_IN/CLOCK_OUT dispatches (and state.currentUserId) have always stored the
      // real `user.id` from useAuth() here, so this keeps the DB-hydrated rows consistent
      // with that pre-existing convention.
      const translatedAttendance = dbAttendance.map((a: any) => {
        const totalMinutes = a.clockIn && a.clockOut
          ? Math.max(0, Math.round((new Date(a.clockOut).getTime() - new Date(a.clockIn).getTime()) / 60000))
          : 0;
        return {
          ...a,
          totalMinutes,
          lateFlag: a.status === 'late',
          source: 'web',
          autoClosed: false,
        };
      });

      const githubCommits = (dbGithub.commits || []).map((c: any) => ({
        id: c.id,
        userId: c.authorUserId || null,
        authorName: c.authorName || null,
        repo: c.repo,
        clientId: null,
        taskId: c.linkedTaskId || null,
        message: c.message,
        additions: c.additions || 0,
        deletions: c.deletions || 0,
        timestamp: c.timestamp,
        isLive: true,
      }));

      const githubRepos = (dbGithub.repos || []).map((repo: any) => {
        const repoCommits = (dbGithub.commits || []).filter((c: any) => c.repo === repo.name);
        return {
          name: repo.name,
          clientId: null,
          commitsThisWeek: repoCommits.length,
          lastPushed: repoCommits[0]?.timestamp ? new Date(repoCommits[0].timestamp).toLocaleDateString() : 'Unknown',
          contributors: Array.from(new Set(repoCommits.map((c: any) => c.authorUserId).filter(Boolean))),
          status: 'active' as const,
        };
      });

      const devProjects = (dbGithub.repos || []).map((repo: any) => {
        const repoCommits = (dbGithub.commits || []).filter((c: any) => c.repo === repo.name);
        const repoPRs = (dbGithub.pullRequests || []).filter((pr: any) => pr.repo === repo.name);
        const developers = Array.from(new Set(repoCommits.map((c: any) => c.authorUserId).filter(Boolean))) as string[];
        return {
          id: repo.id,
          repoName: `${repo.owner}/${repo.name}`,
          clientId: null,
          name: repo.name,
          commitsThisWeek: repoCommits.length,
          developers,
          status: 'active' as const,
          openPRs: repoPRs.filter((pr: any) => pr.state === 'open').length,
          openIssues: repo.openIssues || 0,
          lastPush: repoCommits[0]?.timestamp ? new Date(repoCommits[0].timestamp).toLocaleDateString() : 'Unknown',
          isInternal: repo.name.toLowerCase().includes('internal') || repo.name.toLowerCase().includes('os'),
        };
      });

      const socialAccounts = (dbSocial.accounts || []).map((a: any) => ({
        ...a,
        clientId: toMockClient[a.clientId] || null,
      }));

      const meetingNotes = dbMeetings.map((m: any) => ({
        id: m.id,
        clientId: toMockClient[m.clientId] || null,
        projectId: m.projectId || null,
        processedAt: m.createdAt,
        transcriptSnippet: m.transcriptSnippet,
        result: m.result,
        tasksCreated: m.tasksCreated || [],
        googleEventId: m.googleEventId || null,
      }));

      // userId intentionally left as the real backend UUID, not translated through
      // toMockUser — matches the local START_TIMER dispatch (uses state.currentUserId,
      // the real uuid) and the same convention already used for attendanceLogs.
      const activeTimers = dbActiveTimers.map((t: any) => ({
        taskId: t.task_id,
        userId: t.user_id,
        startedAt: new Date(t.started_at).getTime(),
        accumulated: 0,
      }));

      dispatch({ type: 'HYDRATE_STATE', payload: {
        ...(clientsRes.ok ? { clients: translatedClients } : {}),
        tasks: translatedTasks,
        activeTimers,
        notifications: translatedNotifications,
        attendanceLogs: translatedAttendance,
        githubCommits,
        githubRepos,
        devProjects,
        socialAccounts,
        teamMembers: updatedTeamMembers,
        auditLog: dbAuditLog,
        meetingNotes,
        isGlobalLoading: false,
        globalError: null
      } as any });
      // Everything in dbAuditLog just came from the backend, so it's already persisted —
      // mark it as synced immediately. Without this, the watermark below still points at a
      // locally-generated "AUD-xxxx" id from before this hydration, which will never be
      // found in this backend-sourced array (real UUIDs). That permanently pins boundaryIdx
      // to -1 in the sync effect, causing it to silently re-POST the "newest" entry as a
      // fresh duplicate on every single subsequent fetchData() call, forever.
      if (dbAuditLog[0]?.id) {
        lastSyncedAuditIdRef.current = dbAuditLog[0].id;
      }
      dispatch({ type: 'SET_LOADING', payload: false });
    } catch (err: any) {
      console.error('fetchData failed, keeping local state:', err);
      dispatch({ type: 'SET_LOADING', payload: false });
    }
  }, [user?.id, logout]);

  useEffect(() => {
    if (user) {
      fetchData();
    } else {
      dispatch({ type: 'SET_LOADING', payload: false });
    }
  }, [user?.id, fetchData]);

  // Persist newly-added audit entries to the backend as they're created. addAudit()
  // always prepends new entries to the front of the array, so anything newer than
  // lastSyncedAuditIdRef hasn't been synced yet — this fires for every code path that
  // adds an entry (task changes, timer events, clock in/out, etc.) without needing a
  // matching backend-sync call threaded through each of those individually.
  useEffect(() => {
    if (!user || state.auditLog.length === 0) return;
    const newest = state.auditLog[0];
    if (newest.id === lastSyncedAuditIdRef.current) return;

    const boundaryIdx = lastSyncedAuditIdRef.current
      ? state.auditLog.findIndex(a => a.id === lastSyncedAuditIdRef.current)
      : -1;
    // If the watermark isn't found (first run, or it scrolled out of the fetched window),
    // sync only the newest entry rather than re-posting the whole list.
    const toSync = boundaryIdx === -1 ? state.auditLog.slice(0, 1) : state.auditLog.slice(0, boundaryIdx);

    lastSyncedAuditIdRef.current = newest.id;
    // Task lifecycle events are written by the server itself (authoritative actor + before/after state).
    const SERVER_OWNED = new Set(['task_create', 'task_status_change', 'task_priority_change', 'task_deadline_change', 'task_assign_change', 'task_deleted', 'timer_start', 'timer_stop', 'commented']);
    for (const entry of [...toSync].reverse()) {
      if (entry.entity === 'Task' && SERVER_OWNED.has(entry.action)) continue;
      // Only entries created in this browser (local 'AUD-' ids) are posted. Anything with a server id came FROM the backend
      // (hydrated from the API or restored from the localStorage cache) and is already persisted: re-posting it duplicated
      // server-written events (e.g. client status changes) every time the cached log was restored.
      if (!entry.id.startsWith('AUD-')) continue;
      fetch(`${apiBaseUrl}/api/audit-log`, {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: entry.action,
          entity: entry.entity,
          entityRef: entry.entityRef,
          entityId: entry.entityId,
          clientName: entry.clientName,
          meta: entry.meta,
        }),
      }).catch(err => console.error('Failed to sync audit entry to backend:', err));
    }
  }, [state.auditLog, user]);


  const [isMounted, setIsMounted] = React.useState(false);
  const [stoppingTaskId, setStoppingTaskId] = useState<string | null>(null);
  const [stoppingTaskTargetStatus, setStoppingTaskTargetStatus] = useState<ReasonStatus | null>(null);
  
  // Notification alert sounds & popups
  const [activeToast, setActiveToast] = useState<{ id: string; message: string; taskId?: string } | null>(null);
  const prevNotifsLength = useRef(0);

  // Surfaces backend-sync failures that would otherwise fail silently in the console —
  // e.g. a task whose client/assignee has no real-DB mapping never reaches the server,
  // so it looks fine locally but vanishes the moment fetchData() re-hydrates from the
  // backend on the next login. Without this, that data loss is invisible until it's too late.
  const [syncWarning, setSyncWarning] = useState<string | null>(null);
  const warnSyncFailure = useCallback((message: string) => {
    console.error('[backend sync]', message);
    setSyncWarning(message);
  }, []);
  useEffect(() => {
    if (syncWarning) {
      const t = setTimeout(() => setSyncWarning(null), 10000);
      return () => clearTimeout(t);
    }
  }, [syncWarning]);

  // Work records (tasks, clients, people, money) are never kept in the browser: they are read from the server on every load, so a
  // shared computer or a switched account cannot show someone else's data. Older versions did store them; that copy is removed here.
  useEffect(() => {
    try { localStorage.removeItem('invictus_app_state_v2'); } catch { /* storage unavailable */ }
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setIsMounted(true);
  }, []);

  // Monitor notifications to trigger popups and play audio chime
  useEffect(() => {
    if (!isMounted) return;
    
    const count = state.notifications.length;
    if (count > prevNotifsLength.current) {
      // Find the newly added notification(s)
      const latestNotif = state.notifications[0];
      if (latestNotif && latestNotif.userId === state.currentUserId && Date.now() - new Date(latestNotif.createdAt).getTime() < 120000) { // only what just arrived, not old unread ones on every page load
        // Play synthetic sound chimes
        try {
          const AudioContext = window.AudioContext || (window as any).webkitAudioContext;
          if (AudioContext) {
            const ctx = new AudioContext();
            const playTone = (freq: number, startTime: number, duration: number) => {
              const osc = ctx.createOscillator();
              const gain = ctx.createGain();
              osc.type = 'sine';
              osc.frequency.setValueAtTime(freq, startTime);
              gain.gain.setValueAtTime(0, startTime);
              gain.gain.linearRampToValueAtTime(0.12, startTime + 0.04);
              gain.gain.exponentialRampToValueAtTime(0.001, startTime + duration);
              osc.connect(gain);
              gain.connect(ctx.destination);
              osc.start(startTime);
              osc.stop(startTime + duration);
            };
            const now = ctx.currentTime;
            playTone(523.25, now, 0.35); // C5
            playTone(783.99, now + 0.08, 0.45); // G5 (slack-like double chime)
          }
        } catch (err) {
          console.warn('Audio chime failed:', err);
        }

        // Show sliding toast popup
        setActiveToast({
          id: latestNotif.id,
          message: latestNotif.message,
          taskId: latestNotif.taskId,
        });
      }
    }
    prevNotifsLength.current = count;
  }, [state.notifications, state.currentUserId, isMounted]);

  // Clear toast alert after 4.5 seconds
  useEffect(() => {
    if (activeToast) {
      const t = setTimeout(() => setActiveToast(null), 4500);
      return () => clearTimeout(t);
    }
  }, [activeToast]);

  const getTimerElapsed = useCallback((taskId: string): number => {
    const timer = state.activeTimers.find(t => t.taskId === taskId);
    if (!timer) return 0;
    return Math.floor((Date.now() - timer.startedAt) / 1000);
  }, [state.activeTimers]); // removed state.tickCount

  const getTaskLoggedMinutes = useCallback((taskId: string): number => {
    const task = state.tasks.find(t => t.id === taskId);
    if (!task) return 0;
    const timer = state.activeTimers.find(t => t.taskId === taskId);
    if (!timer) return task.loggedMinutes;
    return task.loggedMinutes + Math.floor((Date.now() - timer.startedAt) / 60000);
  }, [state.tasks, state.activeTimers]); // removed state.tickCount

  const isTimerRunning = useCallback((taskId: string) =>
    state.activeTimers.some(t => t.taskId === taskId),
  [state.activeTimers]);

  // Every change goes to the server first or is undone when the server refuses; the reason is always shown.
  const send = useCallback(async (path: string, method: string, body?: any, what = 'Your change'): Promise<{ ok: boolean; data: any }> => {
    try {
      const res = await fetch(`${apiBaseUrl}${path}`, {
        method, credentials: 'include', keepalive: true, // survives a refresh right after the click
        ...(body === undefined ? {} : { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) warnSyncFailure(`${what} was not saved: ${data?.error || `the server returned ${res.status}`}.`);
      return { ok: res.ok, data };
    } catch {
      warnSyncFailure(`${what} was not saved: the server could not be reached.`);
      return { ok: false, data: {} };
    }
  }, [apiBaseUrl, warnSyncFailure]);

  const startTimer = useCallback(async (taskId: string) => {
    const { ok } = await send(`/api/tasks/${taskId}/timer/start`, 'POST', undefined, 'The timer');
    if (ok) dispatch({ type: 'SET_TIMER', payload: { taskId, userId: stateRef.current.currentUserId, running: true } });
    return ok;
  }, [send]);

  const stopTimer = useCallback(async (taskId: string) => {
    const mine = stateRef.current.currentUserId;
    if (!stateRef.current.activeTimers.some(t => t.taskId === taskId && t.userId === mine)) return true;
    const { ok } = await send(`/api/tasks/${taskId}/timer/stop`, 'POST', undefined, 'The timer');
    if (ok) { dispatch({ type: 'SET_TIMER', payload: { taskId, userId: mine, running: false } }); fetchData(); }
    return ok;
  }, [send, fetchData]);

  const requestStopTimer = useCallback((taskId: string, targetStatus?: ReasonStatus) => {
    setStoppingTaskId(taskId);
    setStoppingTaskTargetStatus(targetStatus || null);
  }, []);


  // Status, the reason for it and the timer are saved by the server in one step. The screen changes only after that.
  const setTaskStatus = useCallback(async (taskId: string, status: Task['status'], note?: string) => {
    const { ok, data } = await send(`/api/tasks/${taskId}`, 'PUT', { status, ...(note?.trim() ? { note: note.trim() } : {}) }, 'The status');
    if (!ok) return false;
    const me = stateRef.current.currentUserId;
    dispatch({ type: 'UPDATE_TASK', payload: { id: taskId, updates: { status: data.status, completedAt: data.completedAt, updatedAt: data.updatedAt, loggedMinutes: data.loggedMinutes } } });
    if (status !== 'in_progress') dispatch({ type: 'SET_TIMER', payload: { taskId, running: false } });
    else if ((data.assignedTo || []).includes(me) && !stateRef.current.activeTimers.some(t => t.taskId === taskId && t.userId === me)) dispatch({ type: 'SET_TIMER', payload: { taskId, userId: me, running: true } });
    fetchData(); // comments, history and notifications written by the server
    return true;
  }, [send, fetchData]);

  // Resolves to the saved task's id, or null when the server refused it (the reason is shown).
  const createTask = useCallback(async (data: Omit<Task, 'id' | 'createdAt' | 'updatedAt' | 'loggedMinutes'> & { id?: string }): Promise<string | null> => {
    const { ok, data: created } = await send('/api/tasks', 'POST', {
      title: data.title, description: data.description, clientId: data.clientId, branchId: data.branchId || undefined, projectId: data.projectId || undefined,
      category: data.category, assignedTo: data.assignedTo || [], priority: data.priority, status: data.status, deadline: data.deadline,
      estimatedHours: data.estimatedHours, tags: data.tags, assets: data.assets, taskType: data.taskType,
      type: data.type || 'task', parentId: data.parentId || null, dependencies: data.dependencies,
    }, 'This task');
    if (!ok) return null;
    dispatch({ type: 'PUT_TASK', payload: created });
    return created.id as string;
  }, [send]);

  // Creates a LoopTask recurrence template (Daily / Every 15 days / Monthly) and its first
  // occurrence. Unlike createTask, this always talks to the backend — a recurrence with no
  // server-side template to regenerate from tomorrow wouldn't mean anything, so there's no
  // local-only fallback path. Returns the first generated task's real id so the caller can
  // reveal it immediately without waiting on the next fetchData().
  const createLoopTask = useCallback(async (data: {
    title: string;
    description?: string;
    clientId: string;
    category: Task['category'];
    priority: Task['priority'];
    assignedTo: string[];
    frequency: 'daily' | 'every_15_days' | 'monthly';
    startsOn?: string;
  }): Promise<{ firstOccurrenceId: string | null; error?: string }> => {
    if (!user) return { firstOccurrenceId: null, error: 'Not authenticated' };

    const dbClientId = clientIdMapRef.current.toDb[data.clientId];
    if (!dbClientId) return { firstOccurrenceId: null, error: 'No backend client mapping for this client' };

    try {
      const res = await fetch(`${apiBaseUrl}/api/loop-tasks`, {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          title: data.title,
          description: data.description,
          clientId: dbClientId,
          category: data.category,
          priority: data.priority,
          assignedTo: data.assignedTo,
          frequency: data.frequency,
          startsOn: data.startsOn,
        }),
      });
      if (!res.ok) {
        const errBody = await res.json().catch(() => ({}));
        return { firstOccurrenceId: null, error: errBody.error || 'Failed to create LoopTask' };
      }
      const { firstOccurrence } = await res.json();
      return { firstOccurrenceId: firstOccurrence?.id || null };
    } catch (err) {
      return { firstOccurrenceId: null, error: 'Could not connect to the server' };
    }
  }, [user, apiBaseUrl]);

  // File attachments. Uploaded bytes live in Postgres (task_assets.file_data) and are served
  // back through an authenticated download endpoint — there are no public file URLs.
  const uploadTaskFile = useCallback(async (taskId: string, file: File): Promise<{ error?: string }> => {
    if (!user) return { error: 'Not authenticated' };
    try {
      const dbTaskId = taskId;
      const formData = new FormData();
      formData.append('file', file);
      // No Content-Type header here on purpose — the browser has to set the multipart
      // boundary itself, and setting it manually breaks the upload.
      const res = await fetch(`${apiBaseUrl}/api/tasks/${dbTaskId}/assets`, {
        method: 'POST',
        credentials: 'include',
        body: formData,
      });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        return { error: data.error || 'Upload failed' };
      }
      return {};
    } catch (err) {
      return { error: 'Could not connect to the server' };
    }
  }, [user, apiBaseUrl]);

  const deleteTaskAsset = useCallback(async (assetId: string): Promise<boolean> => {
    if (!user) return false;
    try {
      const res = await fetch(`${apiBaseUrl}/api/tasks/assets/${assetId}`, {
        method: 'DELETE',
        credentials: 'include',
      });
      return res.ok;
    } catch {
      return false;
    }
  }, [user, apiBaseUrl]);

  const taskAssetDownloadUrl = useCallback(
    (assetId: string) => `${apiBaseUrl}/api/tasks/assets/${assetId}/download`,
    [apiBaseUrl]
  );

  // Quick-add client (name + short code only — see backend POST /api/clients). Registers
  // the new client into both state.clients and clientIdMapRef so createTask's mock->real
  // id translation works immediately, without waiting for the next full fetchData() pass.
  const createClient = useCallback(async (name: string, shortCode: string): Promise<{ id: string } | { error: string }> => {
    if (!user) return { error: 'Not authenticated' };
    try {
      const res = await fetch(`${apiBaseUrl}/api/clients`, {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name, shortCode }),
      });
      const data = await res.json();
      if (!res.ok) return { error: data.error || 'Failed to create client' };

      const newClient: Client = {
        id: data.id,
        code: shortCode.toUpperCase(),
        name,
        category: 'other',
        monthlyRetainerINR: 0,
        agencyFeeINR: 0,
        contractStatus: 'active',
        primaryContact: '',
        notes: '',
        budgetUtilization: 0,
        color: '#2AB182',
      };
      dispatch({ type: 'ADD_CLIENT', payload: newClient });
      clientIdMapRef.current.toDb[data.id] = data.id;
      clientIdMapRef.current.toMock[data.id] = data.id;
      return { id: data.id };
    } catch (err) {
      return { error: 'Could not connect to the server' };
    }
  }, [user]);

  const updateTask = useCallback(async (id: string, updates: Partial<Task>) => {
    const before = stateRef.current.tasks.find(t => t.id === id);
    const { clientId: _client, ...body } = updates as any; // a task never moves to another client
    dispatch({ type: 'UPDATE_TASK', payload: { id, updates: body } });
    const { ok, data } = await send(`/api/tasks/${id}`, 'PUT', body);
    if (!ok) { if (before) dispatch({ type: 'UPDATE_TASK', payload: { id, updates: before } }); return false; }
    dispatch({ type: 'UPDATE_TASK', payload: { id, updates: Object.fromEntries([...Object.keys(body), 'updatedAt'].map(k => [k, data[k]]).filter(([, v]) => v !== undefined)) } });
    return true;
  }, [send]);

  const deleteTask = useCallback(async (id: string): Promise<boolean> => {
    const task = stateRef.current.tasks.find(t => t.id === id);
    if (!task || !(await confirm(`Delete '${task.title}'? This cannot be undone.`, { danger: true, confirmLabel: 'Delete' }))) return false;
    const { ok } = await send(`/api/tasks/${id}`, 'DELETE', undefined, 'The deletion');
    if (ok) dispatch({ type: 'DELETE_TASK', payload: { id } });
    return ok;
  }, [confirm, send]);

  const addTeamMember = useCallback((data: Omit<TeamMember, 'id'>) => dispatch({ type: 'ADD_TEAM_MEMBER', payload: data }), []);
  const updateTeamMember = useCallback((id: string, updates: Partial<TeamMember>) => dispatch({ type: 'UPDATE_TEAM_MEMBER', payload: { id, updates } }), []);
  const setCurrentUser = useCallback((userId: string) => dispatch({ type: 'SET_CURRENT_USER', payload: { userId } }), []);

  // Your own time without the timer: leadership's counts at once, everyone else's waits for approval.
  const logManualTime = useCallback(async (taskId: string, minutes: number, note: string) => {
    const { ok, data } = await send(`/api/tasks/${taskId}/time`, 'POST', { minutes, note }, 'The time entry');
    if (ok) await fetchData();
    return ok ? data.status as 'logged' | 'pending' : null;
  }, [send, fetchData]);

  const decideApproval = useCallback(async (approvalId: string, status: 'approved' | 'rejected', note?: string) => {
    const { ok } = await send(`/api/tasks/approvals/${approvalId}/decision`, 'POST', { status, note }, 'The decision');
    if (ok) await fetchData();
    return ok;
  }, [send, fetchData]);

  const addReviewComment = useCallback(async (taskId: string, text: string) => {
    const { ok } = await send(`/api/tasks/${taskId}/comments`, 'POST', { text }, 'Your comment');
    if (ok) await fetchData();
    return ok;
  }, [send, fetchData]);

  const setScreenShareMode = useCallback((active: boolean) => {
    dispatch({ type: 'SET_SCREEN_SHARE_MODE', payload: active });
  }, []);

  const activeTasks = React.useMemo(() => state.tasks.filter(t => t.status !== 'done'), [state.tasks]);
  const overdueTasks = React.useMemo(() => state.tasks.filter(t => isOverdue(t)), [state.tasks]);
  const todayTasks = React.useMemo(() => state.tasks.filter(t => isDueToday(t)), [state.tasks]);
  const attendance = useCallback(async (action: string, what: string) => { if ((await send(`/api/attendance/${action}`, 'POST', undefined, what)).ok) await fetchData(); }, [send, fetchData]);
  const clockIn = useCallback(() => attendance('clock-in', 'The clock-in'), [attendance]);
  const clockOut = useCallback(() => attendance('clock-out', 'The clock-out'), [attendance]);
  const startBreak = useCallback(() => attendance('break-start', 'The break'), [attendance]);
  const endBreak = useCallback(() => attendance('break-end', 'The end of the break'), [attendance]);

  // User ids are the real backend id everywhere now — no translation needed. Kept as a
  // pass-through rather than removed outright since callers throughout the app still invoke it.
  const getRealUserId = useCallback((mockId: string) => mockId, []);

  const contextValue = React.useMemo(() => ({
    reloadData: fetchData,
    state,
    dispatch,
    activeTasks,
    overdueTasks,
    todayTasks,
    getTimerElapsed,
    getTaskLoggedMinutes,
    isTimerRunning,
    startTimer,
    stopTimer,
    requestStopTimer,
    showNotice: setSyncWarning,
    setTaskStatus,
    createTask,
    createLoopTask,
    uploadTaskFile,
    deleteTaskAsset,
    taskAssetDownloadUrl,
    updateTask,
    deleteTask,
    createClient,
    addTeamMember,
    updateTeamMember,
    setCurrentUser,
    logManualTime,
    decideApproval,
    addReviewComment,
    setScreenShareMode,
    clockIn,
    clockOut,
    startBreak,
    endBreak,
    getRealUserId,
  }), [
    state, fetchData, activeTasks, overdueTasks, todayTasks,
    getTimerElapsed, getTaskLoggedMinutes, isTimerRunning,
    startTimer, stopTimer, requestStopTimer, setTaskStatus,
    createTask, updateTask, deleteTask, createClient, addTeamMember, updateTeamMember,
    setCurrentUser, logManualTime, decideApproval,
    addReviewComment, setScreenShareMode,
    clockIn, clockOut, startBreak, endBreak, getRealUserId
  ]);

  return (
    <AppContext.Provider value={contextValue}>
      {children}
      {isMounted && stoppingTaskId && (
        <StopTimerModal 
          taskId={stoppingTaskId} 
          targetStatus={stoppingTaskTargetStatus}
          onClose={() => {
            setStoppingTaskId(null);
            setStoppingTaskTargetStatus(null);
          }} 
        />
      )}
      
      {isMounted && syncWarning && (
        <div role="alert" className="floating fixed inset-x-4 bottom-6 z-[10000] mx-auto flex max-w-md items-start gap-3 p-4">
          <span aria-hidden className="material-symbols-outlined text-[20px] text-error">error</span>
          <p className="min-w-0 flex-1 text-label text-text [overflow-wrap:anywhere]">{syncWarning}</p>
          <button type="button" aria-label="Dismiss message" className="icon-btn -m-2 flex-none" onClick={() => setSyncWarning(null)}><span aria-hidden className="material-symbols-outlined text-[18px]">close</span></button>
        </div>
      )}

      {/* Toast Alert popup system */}
      {isMounted && activeToast && (
        <>
          <style dangerouslySetInnerHTML={{__html: `
            @keyframes toastSlideIn {
              0% { transform: translateY(20px) scale(0.95); opacity: 0; }
              100% { transform: translateY(0) scale(1); opacity: 1; }
            }
            .animate-toast-slide {
              animation: toastSlideIn 0.35s cubic-bezier(0.16, 1, 0.3, 1) forwards;
            }
          `}} />
          <div 
            onClick={() => {
              if (activeToast.taskId) {
                window.dispatchEvent(new CustomEvent('open-task-drawer', { detail: { taskId: activeToast.taskId } }));
              }
              setActiveToast(null);
            }}
            className="incoming-note floating fixed bottom-6 right-6 z-[9999] p-4 flex items-start gap-3.5 cursor-pointer animate-toast-slide hover:border-[var(--c-primary)] transition-colors max-w-sm"
          >
            <div className="w-8 h-8 rounded-[var(--radius-control)] flex items-center justify-center flex-shrink-0" style={{ background: 'color-mix(in srgb, var(--c-primary) 12%, transparent)' }}>
              <span className="material-symbols-outlined text-[var(--c-primary)]" style={{ fontSize: 20, fontVariationSettings: "'FILL' 1" }} aria-hidden>notifications_active</span>
            </div>
            <div className="flex-1 min-w-0">
              <p className="font-semibold text-label text-[var(--c-text)] leading-tight">New notification</p>
              <p className="text-meta text-[var(--c-text-2)] leading-snug mt-1 break-words">{activeToast.message}</p>
            </div>
            <button aria-label="Dismiss notification" className="text-[var(--c-text-3)] hover:text-[var(--c-text)] flex-shrink-0 p-0.5 rounded hover:bg-[var(--c-hover)] transition-colors" onClick={(e) => { e.stopPropagation(); setActiveToast(null); }}>
              <span className="material-symbols-outlined text-[16px]">close</span>
            </button>
          </div>
        </>
      )}
    </AppContext.Provider>
  );
}

export function useApp() {
  const ctx = useContext(AppContext);
  if (!ctx) throw new Error('useApp must be used inside AppProvider');
  return ctx;
}
