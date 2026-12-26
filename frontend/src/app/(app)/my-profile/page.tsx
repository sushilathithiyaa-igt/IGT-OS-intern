'use client';

import { useApp } from '@/contexts/AppContext';
import { useAuth } from '@/contexts/AuthContext';
import { User, Briefcase, Calendar, Activity, Code, LogOut, Mail as MailIcon } from 'lucide-react';
import { MyAccounts } from '@/components/access/ClientAccounts';
import MyDiscord from '@/components/connections/MyDiscord';
import Panel, { PanelLink } from '@/components/ui/Panel';
import { shortDate } from '@/lib/format';
import { DOCUMENT, EMPLOYMENT, EMPLOYMENT_TYPE } from '@/lib/hr';
import { API_BASE, useApi } from '@/lib/useApi';
import React, { useState, useEffect, useMemo } from 'react';

interface PerformanceMetrics {
  score: number | null;
  hoursThisWeekMinutes: number;
  hoursThisWeekTargetMinutes: number;
  avgWorkMinutesPerActiveDay: number;
}

function formatMinutes(minutes: number): string {
  const h = Math.floor(minutes / 60);
  const m = Math.round(minutes % 60);
  return `${h}h ${m}m`;
}

// The person's own recorded work (GET /api/analytics/me/performance). A value the server cannot work out yet is said, not guessed.
const MyWork = ({ metrics, loading }: { metrics: PerformanceMetrics | null; loading: boolean }) => (
  <div className="ws-kv">
    {([
      ['Score', metrics?.score == null ? 'Not enough finished work yet' : `${metrics.score.toFixed(1)} of 10`],
      ['Task time this week', metrics ? formatMinutes(metrics.hoursThisWeekMinutes) : 'Unavailable'],
      ['Task time per active day', metrics ? formatMinutes(metrics.avgWorkMinutesPerActiveDay || 0) : 'Unavailable'],
    ] as const).map(([l, v]) => <div key={l}><span className="text-text-2">{l}</span><span className="tabular text-right font-medium">{loading ? '…' : v}</span></div>)}
  </div>
);

interface OwnRecord { employee: { employeeId: string | null; managerName: string | null; joiningDate: string | null; employmentStatus: string | null; employmentType: string | null }; documents: { id: string; title: string; category: string }[]; steps: { id: string; kind: string; title: string; dueDate: string | null; doneAt: string | null }[] }
/** What HR has shared with this person, and the way to their own attendance, leave and time. */
const MyRecords = () => {
  const { data, error } = useApi<OwnRecord>('/api/hr/me'), open = data?.steps.filter(s => !s.doneAt) ?? [];
  return (
    <>
      <Panel id="my-time" title="My time and money"><ul className="grid gap-1">{[['/people/attendance', 'Attendance'], ['/people/leave', 'Leave and balances'], ['/people/timesheets', 'Timesheets'], ['/people/expenses', 'Expenses']].map(([href, label]) => <li key={href}><PanelLink href={href}>{label}</PanelLink></li>)}</ul></Panel>
      <MyAccounts />
      <MyDiscord />
      <Panel id="my-documents" title="My documents" subtitle="Shared with you by HR">{!data ? <p className="text-text-2">{error ?? 'Loading…'}</p> : !data.documents.length ? <p className="text-text-2">Nothing has been shared yet.</p> : <ul>{data.documents.map(d => <li key={d.id} className="flex items-center justify-between gap-3 border-b border-border py-2 last:border-0"><span className="min-w-0 [overflow-wrap:anywhere]"><b className="font-medium">{d.title}</b><small className="block text-label text-text-2">{DOCUMENT[d.category]}</small></span><a className="btn-secondary btn-sm" href={`${API_BASE}/api/hr/documents/${d.id}/download`}>Download<span className="sr-only"> {d.title}</span></a></li>)}</ul>}</Panel>
      {open.length > 0 && <Panel id="my-steps" title={open.some(s => s.kind === 'offboarding') ? 'Leaving steps' : 'Joining steps'} subtitle="HR ticks these off"><ul>{open.map(s => <li key={s.id} className="flex justify-between gap-3 border-b border-border py-2 last:border-0"><span>{s.title}</span><span className="text-text-2">{s.dueDate ? shortDate(s.dueDate) : ''}</span></li>)}</ul></Panel>}
    </>
  );
};

export default function MyProfilePage() {
  const { state } = useApp();
  const { user } = useAuth();
  const record = useApi<OwnRecord>('/api/hr/me').data?.employee;
  
  const [performanceMetrics, setPerformanceMetrics] = useState<PerformanceMetrics | null>(null);
  const [metricsLoading, setMetricsLoading] = useState(true);
  const [githubUsername, setGithubUsername] = useState<string | null>(null);
  const [githubUsernameInput, setGithubUsernameInput] = useState('');
  const [githubSaveError, setGithubSaveError] = useState<string | null>(null);
  const [githubSaving, setGithubSaving] = useState(false);
  const [googleEmail, setGoogleEmail] = useState<string | null>(null);
  const [googleConnected, setGoogleConnected] = useState(false);

  useEffect(() => {
    if (!user?.id) return;
    setMetricsLoading(true);
    fetch(`${process.env.NEXT_PUBLIC_API_URL || 'http://localhost:4000'}/api/analytics/me/performance`, {
      credentials: 'include',
    })
      .then(res => res.ok ? res.json() : Promise.reject(res.status))
      .then(data => setPerformanceMetrics(data))
      .catch(err => console.error('Failed to load performance metrics:', err))
      .finally(() => setMetricsLoading(false));

    fetch(`${process.env.NEXT_PUBLIC_API_URL || 'http://localhost:4000'}/api/users/me`, {
      credentials: 'include',
    })
      .then(res => res.ok ? res.json() : Promise.reject(res.status))
      .then(data => {
        setGithubUsername(data.github_username || null);
        setGithubUsernameInput(data.github_username || '');
      })
      .catch(err => console.error('Failed to load github username:', err));

    fetch(`${process.env.NEXT_PUBLIC_API_URL || 'http://localhost:4000'}/api/google/status`, {
      credentials: 'include',
      cache: 'no-store',
    })
      .then(res => res.ok ? res.json() : Promise.reject(res.status))
      .then(data => {
        setGoogleConnected(!!data.connected);
        setGoogleEmail(data.email || null);
      })
      .catch(err => console.error('Failed to load Google account status:', err));
  }, [user?.id]);

  const handleConnectGmail = () => {
    if (!user?.id) return;
    const baseUrl = process.env.NEXT_PUBLIC_API_URL || 'http://localhost:4000';
    window.location.href = `${baseUrl}/api/google/connect`;
  };

  const handleDisconnectGmail = async () => {
    try {
      const baseUrl = process.env.NEXT_PUBLIC_API_URL || 'http://localhost:4000';
      const res = await fetch(`${baseUrl}/api/google/disconnect`, {
        method: 'DELETE',
        credentials: 'include',
      });
      if (res.ok) {
        setGoogleConnected(false);
        setGoogleEmail(null);
      }
    } catch (err) {
      console.error('Failed to disconnect Google account:', err);
    }
  };

  const handleSaveGithubUsername = async () => {
    setGithubSaveError(null);
    setGithubSaving(true);
    try {
      const res = await fetch(`${process.env.NEXT_PUBLIC_API_URL || 'http://localhost:4000'}/api/users/me`, {
        method: 'PATCH',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ githubUsername: githubUsernameInput.trim() || null })
      });
      const data = await res.json();
      if (!res.ok) {
        setGithubSaveError(data.error || 'Failed to save');
        return;
      }
      setGithubUsername(data.github_username || null);
      setGithubUsernameInput(data.github_username || '');
    } catch (e) {
      setGithubSaveError('Failed to save');
    } finally {
      setGithubSaving(false);
    }
  };

  // Falls back to the real authenticated user when they're not in the hardcoded
  // TEAM_MEMBERS mock roster (any employee added after that list was seeded) — same
  // fallback pattern already used in my-workspace/page.tsx. Fields TeamMember has that
  // the raw auth User doesn't get placeholder values so nothing renders as undefined.
  // Memoized so the fallback object has a stable reference across renders — without
  // this, a fresh object literal every render retriggers the currentUser-effect below
  // in an infinite loop.
  const mockMatch = state.teamMembers.find(m => m.id === user?.id || (user?.email && m.email === user.email));
  const currentUser = useMemo(() => {
    if (mockMatch) return mockMatch;
    if (!user) return undefined;
    return { ...user, phoneNumber: '', emergencyContact: '', employeeId: 'N/A', title: '', dateJoined: '', leavesAvailable: 0, leavesTaken: 0 } as typeof state.teamMembers[number];
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mockMatch, user?.id]);

  if (!currentUser) {
    return (
      <div className="p-8 text-center text-app-text2">
        User profile not found.
      </div>
    );
  }

  return (
    <div className="page-enter space-y-6">
      <header className="mb-8 flex flex-wrap gap-3 items-center justify-between">
        <div>
          <h1 className="page-title text-app-text">My Profile</h1>
          <p className="text-sm text-app-text2 mt-1">Your details, documents and connected accounts.</p>
        </div>
      </header>

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        
        {/* Left Column - Personal & Employment Info */}
        <div className="lg:col-span-2 space-y-6">
          <div className="card p-6">
            <h2 className="text-base font-semibold mb-6 flex items-center gap-2">
              <User aria-hidden="true" className="w-5 h-5 text-primary" /> Personal Details
            </h2>
            
            <div className="grid grid-cols-1 gap-6">
              <div>
                <div className="text-meta font-semibold text-app-text2 mb-1 block">Full Name</div>
                <div className="text-app-text font-medium">{currentUser.name}</div>
              </div>
              <div>
                <div className="text-meta font-semibold text-app-text2 mb-1 block">Email</div>
                <div className="text-app-text font-medium break-all">{currentUser.email}</div>
              </div>
            </div>
          </div>

          <div className="card p-6">
            <h2 className="text-base font-semibold mb-6 flex items-center gap-2">
              <Briefcase aria-hidden="true" className="w-5 h-5 text-text-2" /> Employment Details
            </h2>
            
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-6">
              <div>
                <div className="text-meta font-semibold text-app-text2 mb-1 block">Employee ID</div>
                <div className="text-app-text font-medium">{record?.employeeId || 'Not recorded'}</div>
              </div>
              <div>
                <div className="text-meta font-semibold text-app-text2 mb-1 block">Role / Title</div>
                <div className="text-app-text font-medium capitalize">
                  {currentUser.title || currentUser.role.replace('_', ' ')}
                </div>
              </div>
              <div>
                <div className="text-meta font-semibold text-app-text2 mb-1 block">Department</div>
                <div className="text-app-text font-medium">{currentUser.department}</div>
              </div>
              <div>
                <div className="text-meta font-semibold text-app-text2 mb-1 block">Date Joined</div>
                <div className="text-app-text font-medium flex items-center gap-2">
                  <Calendar aria-hidden="true" className="w-4 h-4 text-app-text2" />
                  {record?.joiningDate ? shortDate(record.joiningDate) : 'Not recorded'}
                </div>
              </div>
              <div>
                <div className="text-meta font-semibold text-app-text2 mb-1 block">Reporting manager</div>
                <div className="text-app-text font-medium">{record?.managerName ?? 'Not set'}</div>
              </div>
              <div>
                <div className="text-meta font-semibold text-app-text2 mb-1 block">Employment</div>
                <div className="text-app-text font-medium">{[EMPLOYMENT[record?.employmentStatus ?? ''], EMPLOYMENT_TYPE[record?.employmentType ?? '']].filter(Boolean).join(', ') || 'Not recorded'}</div>
              </div>
            </div>
          </div>

          <div className="card p-6">
            <h2 className="text-base font-semibold mb-2 flex items-center gap-2">
              <Code aria-hidden="true" className="w-5 h-5 text-text-2" /> Developer Settings
            </h2>
            <p className="text-xs text-app-text2 mb-4">
              Link your GitHub account so commits and pull requests you push are attributed to you in Development activity.
            </p>
            <div className="flex flex-wrap items-end gap-3">
              <div className="flex-1 min-w-[160px]">
                <label htmlFor="profile-github" className="text-meta font-semibold text-app-text2 mb-1 block">GitHub Username</label>
                <input
                  type="text"
                  id="profile-github"
                  value={githubUsernameInput}
                  onChange={(e) => { setGithubUsernameInput(e.target.value); setGithubSaveError(null); }}
                  className="input-base"
                  placeholder="e.g. octocat"
                />
              </div>
              <button
                onClick={handleSaveGithubUsername}
                disabled={githubSaving || githubUsernameInput.trim() === (githubUsername || '')}
                className="btn-secondary"
              >
                {githubSaving ? 'Saving…' : 'Save'}
              </button>
            </div>
            {githubSaveError && <p className="text-xs text-error mt-2" role="alert">{githubSaveError}</p>}
            {githubUsername && !githubSaveError && (
              <p className="text-xs text-app-text2 mt-2">Linked as <span className="text-app-text font-medium">@{githubUsername}</span></p>
            )}
          </div>

          <div className="card p-6">
            <h2 className="text-base font-semibold mb-2 flex items-center gap-2">
              <MailIcon aria-hidden="true" className="w-5 h-5 text-text-2" /> Google Account
            </h2>
            <p className="text-xs text-app-text2 mb-4">
              Connect your Google account to sync Calendar events and import Gmail meeting recaps.
            </p>
            <div className="flex items-center gap-3">
              <button
                onClick={handleConnectGmail}
                className="btn-secondary"
              >
                {googleConnected ? 'Reconnect Google Account' : 'Connect Gmail'}
              </button>
              {googleConnected && (
                <button
                  onClick={handleDisconnectGmail}
                  className="btn-danger"
                >
                  <LogOut aria-hidden="true" className="w-4 h-4" /> Logout
                </button>
              )}
              {googleConnected && (
                googleEmail ? (
                  <span className="text-xs text-app-text2">Connected as <span className="text-app-text font-medium">{googleEmail}</span></span>
                ) : (
                  <span className="text-xs text-app-text2">Connected — email unknown, reconnect to verify which account</span>
                )
              )}
            </div>
          </div>
        </div>

        {/* Right Column - Performance & Leaves */}
        <div className="space-y-6">
          <div className="card p-6">
            <h2 className="text-base font-semibold mb-6 flex items-center gap-2">
              <Activity aria-hidden="true" className="w-5 h-5 text-primary" /> Performance & Metrics
            </h2>
            
            <MyWork metrics={performanceMetrics} loading={metricsLoading} />
          </div>

          <MyRecords />
        </div>

      </div>
    </div>
  );
}
