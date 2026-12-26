'use client';

import { useEffect, useMemo, useState } from 'react';
import { ArrowRight, Loader2, FlaskConical } from 'lucide-react';
import Avatar from '@/components/ui/Avatar';
import { DemoAccount, fetchDemoAccounts, groupDemoAccounts, demoSignIn, workspaceLabel, departmentLabel } from '@/lib/demo';

type Set = 'core' | 'team' | 'fixture';
const ROLE_LABEL: Record<string, string> = { admin: 'Admin', super_admin: 'Super admin', ops: 'Operations', team: 'Team', viewer: 'Viewer' };

// One-click sign-in as a seeded, fictional DEMO account. Only mounted when the backend reports local demo mode.
// Uses semantic tokens so it renders correctly on the dark login screen (wrap in data-theme="dark") and in the app shell.
export default function DemoWorkspaceSelector({ activeId, heading = 'Explore Invictus OS' }: { activeId?: string; heading?: string }) {
  const [accounts, setAccounts] = useState<DemoAccount[] | null>(null);
  const [error, setError] = useState('');
  const [pending, setPending] = useState<string | null>(null);
  const [group, setGroup] = useState<Set | null>(null); // which account set is shown; the fictional examples come first

  useEffect(() => {
    let cancelled = false;
    fetchDemoAccounts().then(a => { if (!cancelled) setAccounts(a); }).catch(e => { if (!cancelled) setError(e.message); });
    return () => { cancelled = true; };
  }, []);

  const sets = useMemo<Record<Set, DemoAccount[]>>(() => ({
    core: (accounts ?? []).filter(a => a.core),
    team: (accounts ?? []).filter(a => (a.group ?? 'fixture') === 'team'),
    fixture: (accounts ?? []).filter(a => (a.group ?? 'fixture') === 'fixture'),
  }), [accounts]);
  const active = (accounts ?? []).find(a => a.id === activeId);
  const shown: Set = group ?? (active && !active.core ? (active.group === 'fixture' ? 'fixture' : 'team') : sets.core.length ? 'core' : sets.team.length ? 'team' : 'fixture');
  const groups = useMemo(() => groupDemoAccounts(sets[shown]), [sets, shown]);

  const choose = async (a: DemoAccount) => {
    if (pending) return;
    setPending(a.id);
    setError('');
    try {
      await demoSignIn(a.id); // navigates away on success
    } catch (e) {
      setError((e as Error).message);
      setPending(null);
    }
  };

  return (
    <section aria-labelledby="demo-selector-heading" className="w-full">
      <div className="flex flex-wrap items-center gap-3 mb-1">
        <h2 id="demo-selector-heading" className="text-[24px] font-bold leading-[30px] tracking-[-.02em] text-text">{heading}</h2>
        <span className="inline-flex items-center gap-1.5 rounded-full bg-warning-soft px-2.5 py-1 text-meta font-medium text-warning">
          <FlaskConical className="w-3.5 h-3.5" aria-hidden /> Demo data
        </span>
      </div>
      <p className="mb-6 max-w-[70ch] text-lead text-text-2">
        Fictional people and fictional records on this computer only. Each account has the real permissions of its job. Nobody needs a password here, and none of this exists on the live system.
      </p>

      {accounts && (sets.team.length > 0 || sets.fixture.length > sets.core.length) && (
        <div role="group" aria-label="Account set" className="seg mb-6">
          {([['core', 'Demo accounts', sets.core.length], ['fixture', 'Test fixtures', sets.fixture.length], ['team', 'Team register', sets.team.length]] as const).filter(x => x[2] > 0).map(([k, label, n]) => (
            <button key={k} type="button" aria-pressed={shown === k} onClick={() => setGroup(k)}>{label} <span className="tabular ml-1 font-normal">{n}</span></button>
          ))}
        </div>
      )}

      {error && (
        <div role="alert" className="mb-4 rounded-[var(--radius-control)] bg-error-soft px-3 py-2.5 text-label text-error">{error}</div>
      )}
      {!accounts && !error && <p className="text-body text-text-2" role="status">Loading demo accounts…</p>}

      <div className="space-y-6">
        {groups.map(g => (
          <div key={g.key}>
            <h3 className="mb-2 text-label font-semibold text-text-2">{g.label}</h3>
            <ul className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
              {g.accounts.map(a => {
                const isActive = a.id === activeId;
                return (
                  <li key={a.id} className={`flex flex-col gap-4 rounded-[var(--radius-card)] border bg-surface p-4 ${isActive ? 'border-primary' : 'border-border'}`}>
                    <div className="flex items-start gap-3">
                      <Avatar name={a.name} size={36} />
                      <div className="min-w-0 [overflow-wrap:anywhere]">
                        <p className="text-lead font-semibold leading-5 text-text">{a.name}</p>
                        <p className="text-label text-text-2">{a.title}</p>
                        <p className="mt-1.5 text-label text-text-2">{a.department === 'hr' ? 'HR' : departmentLabel(a.department)} department, {(ROLE_LABEL[a.role] || a.role).toLowerCase()} access. Opens {workspaceLabel(a.destination)}.</p>
                      </div>
                    </div>
                    <button type="button" onClick={() => choose(a)} disabled={!!pending} aria-label={`Continue as ${a.title}, ${a.name}`} className="btn-secondary mt-auto w-full">
                      {pending === a.id ? <><Loader2 className="h-4 w-4 animate-spin" aria-hidden />Signing in…</> : <>Continue<ArrowRight className="h-4 w-4" aria-hidden /></>}
                    </button>
                  </li>
                );
              })}
            </ul>
          </div>
        ))}
      </div>
    </section>
  );
}
