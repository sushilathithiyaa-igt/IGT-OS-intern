'use client';

import { useEffect, useState } from 'react';
import { api, ApiError } from '@/lib/adminApi';
import Panel from '@/components/ui/Panel';

interface Entry { id: string; timestamp: string; actor: string; action: string; entity: string; entityRef: string; clientName?: string; meta?: Record<string, any> | string | null }

const LABEL: Record<string, string> = {
  employee_invited: 'invited', employee_invite_resent: 're-issued the invitation link for', invitation_accepted: 'accepted the invitation', employee_updated: 'updated',
  password_reset_issued: 'reset access for', employee_disabled: 'disabled', employee_reactivated: 'reactivated',
  client_archived: 'archived client', client_restored: 'restored client', client_assignment_added: 'assigned work on', client_assignment_ended: 'ended an assignment on',
  engagement_status_set: 'changed the engagement status of',
};
const MANAGEMENT = new Set(Object.keys(LABEL));

// The audit API returns `meta` as the stored JSON text.
const metaOf = (e: Entry): Record<string, any> => {
  if (!e.meta) return {};
  if (typeof e.meta !== 'string') return e.meta;
  try { return JSON.parse(e.meta) || {}; } catch { return {}; }
};

function detail(e: Entry): string {
  const m = metaOf(e);
  if (e.action === 'employee_updated' && m.changes) {
    const keys = Object.keys(m.changes).map(k => k.replace(/([A-Z])/g, ' $1').toLowerCase());
    return `${keys.join(', ')}${m.sessionsRevoked ? ' · sessions ended' : ''}`;
  }
  if (e.action === 'employee_disabled') return [m.reason, m.openTasksStillAttributed ? `${m.openTasksStillAttributed} open tasks still attributed` : null].filter(Boolean).join(' · ');
  if (e.action === 'client_assignment_added' || e.action === 'client_assignment_ended') return [m.employee, m.function].filter(Boolean).join(' · ');
  if (e.action === 'client_archived') return m.reason || '';
  if (e.action === 'engagement_status_set') return m.from && m.to ? `${m.from} → ${m.to}` : '';
  return '';
}

// Server-written audit trail for people and client management. Read-only: entries cannot be posted or edited from the browser.
export default function AdminActivity({ refreshKey }: { refreshKey: number }) {
  const [rows, setRows] = useState<Entry[] | null>(null);
  const [error, setError] = useState('');
  useEffect(() => {
    api<Entry[]>('/api/audit-log').then(r => setRows(r.filter(e => MANAGEMENT.has(e.action) && ['Employee', 'Client'].includes(e.entity)).slice(0, 80)))
      .catch(e => setError(e instanceof ApiError ? e.message : 'Could not load activity.'));
  }, [refreshKey]);
  return (
    <Panel title="Management activity" subtitle="Recorded by the server with the verified actor. Newest first." bodyClassName="p-0">
      {error && <p role="alert" className="px-5 py-4 text-label text-[var(--c-error)]">{error}</p>}
      {!error && rows === null && <p role="status" className="px-5 py-4 text-body text-[var(--c-text-3)]">Loading…</p>}
      {rows && rows.length === 0 && <p className="px-5 py-8 text-center text-body text-[var(--c-text-3)]">No management activity recorded yet.</p>}
      {rows && rows.length > 0 && (
        <ol className="divide-y divide-[var(--c-border)]">
          {rows.map(e => (
            <li key={e.id} className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 px-4 py-3 md:px-5">
              <p className="min-w-0 text-body text-[var(--c-text)]"><span className="font-semibold">{e.actor}</span> {LABEL[e.action]} <span className="font-semibold">{e.entityRef}</span>
                {detail(e) && <span className="text-[var(--c-text-3)]"> — {detail(e)}</span>}</p>
              <time dateTime={e.timestamp} className="shrink-0 text-meta tabular text-[var(--c-text-3)]">{new Date(e.timestamp).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' })}</time>
            </li>
          ))}
        </ol>
      )}
    </Panel>
  );
}
