'use client';

import { Suspense, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import ReportDialog from '@/components/daily/ReportDialog';
import TeamDay from '@/components/daily/TeamDay';
import { Loading, TableBox } from '@/components/hr/shared';
import PageHeader from '@/components/ui/PageHeader';
import Panel from '@/components/ui/Panel';
import StatusChip from '@/components/ui/StatusChip';
import Tabs from '@/components/ui/Tabs';
import { useAuth } from '@/contexts/AuthContext';
import { DAILY, inShort, type MyDays } from '@/lib/daily';
import { shortDate } from '@/lib/format';
import { isStaffRole } from '@/lib/taskRights';
import { useApi } from '@/lib/useApi';

function Mine() {
  const { data, error, reload } = useApi<MyDays>('/api/daily-reports/mine'), [open, setOpen] = useState<string | null>(null);
  return <Panel id="my-days" title="Your last two weeks" subtitle="A day can be confirmed or corrected for one week.">
    {!data ? <Loading error={error} reload={reload} what="Your reports" /> : <TableBox label="Your daily reports"><table className="ws-table"><thead><tr><th scope="col">Day</th><th scope="col">Report</th><th scope="col">Recorded</th></tr></thead><tbody>{data.days.map(d => { const [word, tone] = DAILY[d.state]; return <tr key={d.day}><td><button type="button" className="text-left font-medium hover:text-primary" onClick={() => setOpen(d.day)}>{d.day === data.today ? 'Today' : shortDate(d.day)}</button></td><td><StatusChip tone={tone}>{d.state === 'away' && d.label ? `Away, ${d.label}` : word}</StatusChip></td><td>{inShort(d) || <span className="text-text-2">Nothing</span>}</td></tr>; })}</tbody></table></TableBox>}
    {open && <ReportDialog path={`/api/daily-reports/me?day=${open}`} onClose={() => setOpen(null)} onChanged={reload} />}
  </Panel>;
}
function Daily() {
  const { user } = useAuth(), team = isStaffRole(user?.role) || !!user?.isHead, q = useSearchParams(), [tab, setTab] = useState(q.get('tab') === 'team' ? 'team' : 'mine'), shown = team ? tab : 'mine';
  return <div className="ws">
    <PageHeader title="Daily reports" subtitle="Written from the work that was recorded. You only check and confirm." />
    {team && <Tabs label="Daily reports" value={tab} onChange={setTab} tabs={[{ key: 'mine', label: 'Mine' }, { key: 'team', label: isStaffRole(user?.role) ? 'Everybody' : 'My department' }]} />}
    <div {...(team ? { role: 'tabpanel', id: `panel-${shown}`, 'aria-labelledby': `tab-${shown}`, tabIndex: 0 } : {})} className="mt-[18px]">{shown === 'team' ? <TeamDay /> : <Mine />}</div>
  </div>;
}
export default function DailyPage() { return <Suspense fallback={null}><Daily /></Suspense>; }
