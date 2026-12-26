// Thin typed client for the Admin / people-management API. Cookies carry the session; nothing here ever handles a password.
export const API_BASE = process.env.NEXT_PUBLIC_API_URL || 'http://localhost:4000';

export class ApiError extends Error {
  status: number; code?: string;
  constructor(status: number, message: string, code?: string) { super(message); this.status = status; this.code = code; }
}

// A revoked or disabled session answers 401 with one of these codes; the shell listens and signs the person out at once.
export const SESSION_ENDED_EVENT = 'igt:session-ended';

export async function api<T = unknown>(path: string, init: RequestInit & { json?: unknown } = {}): Promise<T> {
  const { json, headers, ...rest } = init;
  const res = await fetch(`${API_BASE}${path}`, {
    credentials: 'include', ...rest,
    headers: { ...(json !== undefined ? { 'Content-Type': 'application/json' } : {}), ...headers },
    body: json !== undefined ? JSON.stringify(json) : rest.body,
  });
  let data: any = null;
  try { data = await res.json(); } catch { /* empty body */ }
  if (!res.ok) {
    if (res.status === 401 && (data?.code === 'SESSION_REVOKED' || data?.code === 'ACCOUNT_DISABLED') && typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent(SESSION_ENDED_EVENT, { detail: data.code }));
    }
    throw new ApiError(res.status, data?.error || `Request failed (${res.status})`, data?.code);
  }
  return data as T;
}

export type AccountStatus = 'invited' | 'active' | 'disabled';
export interface AdminEmployee {
  id: string; name: string; email: string; role: string; department: string | null; title: string | null; color: string | null;
  isHead: boolean; accountStatus: AccountStatus; reportingManagerId: string | null; reportingManagerName: string | null;
  secondaryFunctions: string[]; adminNote: string | null; isDemo: boolean; demoGroup: string | null;
  deactivatedAt: string | null; deactivationReason: string | null; activeAssignments: number; openTasks: number; pendingLinkExpiresAt: string | null;
}
export interface Invitation { setupUrl: string; expiresAt: string; purpose: 'invite' | 'reset' }
export interface ClientAssignment { id: string; userId: string; userName: string; function: string; note: string | null; assignedAt: string }

export const ROLE_LABEL: Record<string, string> = { super_admin: 'Super admin', admin: 'Admin', ops: 'Operations', team: 'Team', viewer: 'Viewer' };
export const DEPARTMENT_LABEL: Record<string, string> = {
  bd: 'Business development', operations: 'Operations', design: 'Design', development: 'Development', video: 'Video',
  performance_marketing: 'Performance marketing', sales: 'Sales', social_media: 'Social media', finance: 'Finance', hr: 'HR',
};
export const FUNCTION_LABEL: Record<string, string> = {
  social_media: 'Social media', bde: 'Business development', operations: 'Operations', editing: 'Editing', design: 'Design',
  development: 'Development', performance_marketing: 'Performance marketing',
};
export const ASSIGNMENT_FUNCTION_LABEL: Record<string, string> = {
  account_owner: 'Account owner', backup_owner: 'Backup owner', performance_marketing: 'Performance marketing', social_media: 'Social media', creative: 'Creative',
  editing: 'Editing', development: 'Development', operations: 'Operations',
};
/** What a person can be added for. The owner and the backup are set under Ownership on the client page, with their history. */
export const TEAM_FUNCTIONS = Object.entries(ASSIGNMENT_FUNCTION_LABEL).filter(([k]) => !['account_owner', 'backup_owner'].includes(k));
export const STATUS_LABEL: Record<AccountStatus, string> = { invited: 'Invited', active: 'Active', disabled: 'Disabled' };
