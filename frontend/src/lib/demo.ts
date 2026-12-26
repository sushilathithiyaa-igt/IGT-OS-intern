// Local demo mode client helpers. The backend is the authority (it 404s every /api/demo route unless it proves it is a
// local demo environment); the frontend only asks. No credentials ever pass through here - a demo sign-in is just an
// account id, and the server issues the same HttpOnly cookie session a normal login does.
const API = process.env.NEXT_PUBLIC_API_URL || 'http://localhost:4000';

export interface DemoAccount {
  id: string;
  name: string;
  role: 'admin' | 'ops' | 'team' | string;
  department: string;
  title: string;
  isHead: boolean;
  destination: string;
  core?: boolean; // one of the fourteen accounts offered first, one per job
  group?: 'team' | 'fixture' | string; // team = confirmed Invictus register; fixture = fictional automated-test personas
}

export async function fetchDemoEnabled(): Promise<boolean> {
  try {
    const res = await fetch(`${API}/api/demo/status`, { credentials: 'include' });
    return res.ok && !!(await res.json()).enabled;
  } catch {
    return false;
  }
}

export async function fetchDemoAccounts(): Promise<DemoAccount[]> {
  const res = await fetch(`${API}/api/demo/accounts?group=all`, { credentials: 'include' });
  if (!res.ok) throw new Error('Demo accounts are not available');
  return (await res.json()).accounts as DemoAccount[];
}

// Ends the previous session (server revokes it), starts the new one, then does a FULL page load into the destination
// so no in-memory app state from the previous account can survive into the new one.
export async function demoSignIn(accountId: string): Promise<void> {
  const res = await fetch(`${API}/api/demo/login`, {
    method: 'POST',
    credentials: 'include',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ accountId }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data.user) throw new Error(data.error || 'Could not start the demo session');
  try { localStorage.removeItem('invictus_app_state_v2'); } catch { /* storage unavailable */ }
  window.location.assign(data.user.destination || '/my-workspace');
}

// Persona groups for the selector, ordered the way leadership reads an agency.
export const PERSONA_GROUPS: { key: string; label: string; match: (a: DemoAccount) => boolean }[] = [
  { key: 'leadership', label: 'Leadership', match: a => a.role === 'admin' || a.role === 'super_admin' },
  { key: 'hr', label: 'HR', match: a => a.department === 'hr' },
  { key: 'finance', label: 'Finance', match: a => a.department === 'finance' },
  { key: 'marketing', label: 'Marketing', match: a => a.department === 'social_media' || a.department === 'performance_marketing' },
  { key: 'creative', label: 'Creative', match: a => a.department === 'design' || a.department === 'video' },
  { key: 'development', label: 'Development', match: a => a.department === 'development' },
  { key: 'sales', label: 'Sales', match: a => a.department === 'sales' || a.department === 'bd' },
  { key: 'operations', label: 'Operations', match: () => true },
];

export function groupDemoAccounts(accounts: DemoAccount[]) {
  const seen = new Set<string>();
  const shown = ['leadership', 'operations', 'marketing', 'creative', 'development', 'sales', 'hr', 'finance'];
  return PERSONA_GROUPS.map(g => ({
    ...g,
    accounts: accounts.filter(a => !seen.has(a.id) && g.match(a) && seen.add(a.id)),
  })).filter(g => g.accounts.length > 0).sort((a, b) => shown.indexOf(a.key) - shown.indexOf(b.key));
}

export const WORKSPACE_LABELS: Record<string, string> = {
  '/dashboard': 'Command Centre',
  '/dashboard/coo': 'Command Centre',
  '/dashboard/ops': 'Command Centre',
  '/my-workspace': 'My Day',
};
export const workspaceLabel = (dest: string) => WORKSPACE_LABELS[dest] || dest;
export const departmentLabel = (d: string) =>
  d === 'bd' ? 'Business development' : d.replace(/_/g, ' ').replace(/\b\w/g, c => c.toUpperCase());
