'use client';

import { Suspense, useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Loading } from '@/components/hr/shared';
import { ImportForm, MeetingTable } from '@/components/meetings/MeetingInbox';
import PageHeader from '@/components/ui/PageHeader';
import Panel, { PanelLink } from '@/components/ui/Panel';
import Tabs from '@/components/ui/Tabs';
import { useApp } from '@/contexts/AppContext';
import { useAuth } from '@/contexts/AuthContext';
import { shortDate } from '@/lib/format';
import { fetchGoogleCalendarEvents, type GoogleEvent } from '@/lib/googleCalendar';
import type { MeetingRow } from '@/lib/meetings';
import { addDays, localDay } from '@/lib/taskDates';
import { useApi } from '@/lib/useApi';

/** Meeting notes come in, a person checks what was found, and only then tasks, decision drafts and commitments are made. */
function Meetings() {
  const { showNotice } = useApp(), { user } = useAuth(), router = useRouter(), { data, error, reload } = useApi<{ today: string; meetings: MeetingRow[] }>('/api/meetings/inbox');
  const [tab, setTab] = useState('open'), [bring, setBring] = useState<{ title: string; heldOn: string; source: string; sourceRef: string } | true | null>(null), [cal, setCal] = useState<{ events: GoogleEvent[]; connected: boolean } | null>(null);
  useEffect(() => { if (tab !== 'calendar' || !user || cal) return; const now = localDay(); void fetchGoogleCalendarEvents(true, `${addDays(now, -30)}T00:00:00Z`, `${addDays(now, 1)}T00:00:00Z`).then(setCal); }, [tab, user, cal]);
  const all = data?.meetings ?? [], open = all.filter(m => m.review === 'open'), view = user?.role === 'viewer', past = (cal?.events ?? []).filter(e => e.start.dateTime && localDay(new Date(e.start.dateTime)) <= localDay()).sort((a, b) => b.start.dateTime.localeCompare(a.start.dateTime));
  return <div className="ws"><PageHeader title="Meetings" subtitle="Bring in notes, check what was found, and confirm it." actions={!view && <button type="button" className="btn-primary" onClick={() => setBring(true)}>Bring in notes</button>} />
    <Tabs label="Meetings" value={tab} onChange={setTab} tabs={[{ key: 'open', label: 'To check', count: open.length }, { key: 'all', label: 'All meetings' }, { key: 'calendar', label: 'From my calendar' }]} />
    <div role="tabpanel" id={`panel-${tab}`} aria-labelledby={`tab-${tab}`} tabIndex={0} className="mt-[18px]">
      {tab === 'calendar' ? <Panel id="calendar" title="Past meetings in your calendar" subtitle="Choose one to bring in its notes.">{!cal ? <Loading error={null} what="Your calendar" /> : !cal.connected ? <p className="text-text-2">Your Google Calendar is not connected. You can bring in notes without it. <PanelLink href="/calendar">Connect it</PanelLink></p> : !past.length ? <p className="text-text-2">No meeting in the last 30 days.</p> : <ul>{past.map(e => { const day = localDay(new Date(e.start.dateTime)); return <li key={e.id} className="flex flex-wrap items-center justify-between gap-3 border-b border-border py-2.5 last:border-0"><span>{e.summary}<small className="block text-label text-text-2">{shortDate(day)}</small></span>{!view && <button type="button" className="btn-secondary btn-sm" onClick={() => setBring({ title: e.summary ?? '', heldOn: day, source: 'calendar', sourceRef: e.id })}>Bring in notes<span className="sr-only"> for {e.summary}</span></button>}</li>; })}</ul>}</Panel>
        : <Panel id="meetings" title={tab === 'open' ? 'To check' : 'All meetings'}>{!data ? <Loading error={error} reload={reload} what="Meetings" /> : !(tab === 'open' ? open : all).length ? <p className="text-text-2">{tab === 'open' ? 'Nothing to check.' : 'No meeting is recorded that you can open.'}</p> : <MeetingTable rows={tab === 'open' ? open : all} />}</Panel>}
    </div>
    {bring && <ImportForm start={bring === true ? undefined : bring} onClose={() => setBring(null)} onDone={m => { if (!m.isNew) showNotice('This meeting was already here. Nothing was added twice.'); router.push(`/meetings/${m.id}`); }} />}</div>;
}
export default function Page() { return <Suspense fallback={null}><Meetings /></Suspense>; }
