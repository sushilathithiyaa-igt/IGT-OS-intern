'use client';

import { useParams } from 'next/navigation';
import { Loading } from '@/components/hr/shared';
import { MeetingReview } from '@/components/meetings/MeetingInbox';
import OldMeeting from '@/components/meetings/OldMeeting';
import PageHeader from '@/components/ui/PageHeader';
import Panel, { PanelLink } from '@/components/ui/Panel';
import { shortDate } from '@/lib/format';
import type { MeetingFull, MeetingRow } from '@/lib/meetings';
import { useApi } from '@/lib/useApi';

/** One meeting. Meetings analysed before the inbox existed keep their own page. */
export default function MeetingPage() {
  const id = String(useParams().id), list = useApi<{ meetings: MeetingRow[] }>('/api/meetings/inbox'), row = list.data?.meetings.find(m => m.id === id), { data: m, error, reload } = useApi<MeetingFull>(list.data && !row?.old ? `/api/meetings/${id}/inbox` : null);
  if (row?.old) return <OldMeeting />;
  return <div className="ws"><PageHeader title={m?.title ?? 'Meeting'} subtitle={m ? [shortDate(m.heldOn), m.clientName].filter(Boolean).join(' · ') : ''} actions={<PanelLink href="/meetings">All meetings</PanelLink>} />{m ? <MeetingReview m={m} onChange={reload} /> : <Panel title="Meeting">{error?.includes('(404)') ? <p className="text-text-2">Meeting not found, or it is not open to you.</p> : <Loading error={error ?? list.error} reload={reload} what="This meeting" />}</Panel>}</div>;
}
