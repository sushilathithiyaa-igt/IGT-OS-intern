'use client';

import { useState } from 'react';
import { FormDialog, INPUT, Lbl, Loading, Stepper, TableBox } from '@/components/hr/shared';
import Panel, { PanelLink } from '@/components/ui/Panel';
import StatusChip from '@/components/ui/StatusChip';
import { useAuth } from '@/contexts/AuthContext';
import { DEPARTMENT_LABEL } from '@/lib/adminApi';
import { DAILY, inShort, type Shared, type Team } from '@/lib/daily';
import { plural, shortDate } from '@/lib/format';
import { send } from '@/lib/hr';
import { addDays, localDay } from '@/lib/taskDates';
import { useApi } from '@/lib/useApi';
import ReportDialog from './ReportDialog';

const People = ({ names }: { names: string[] }) => <>{names.join(', ')}</>;
function Group({ title, list, empty }: { title: string; list: Shared[]; empty?: string }) {
  const [all, setAll] = useState(false);
  if (!list.length && !empty) return null;
  return <section aria-label={title}><h3 className="ws-group">{title} {list.length > 0 && <span className="tabular font-normal text-text-2">{list.length}</span>}</h3>{!list.length ? <p className="py-1.5 text-text-2">{empty}</p> : <ul>{(all ? list : list.slice(0, 6)).map(l => <li key={l.id} className="border-b border-border py-2 last:border-0 [overflow-wrap:anywhere]"><b className="block font-medium leading-5">{l.title}</b><small className="block text-label text-text-2">{[l.client, l.what].filter(Boolean).join(' · ')}{l.client || l.what ? ' · ' : ''}<People names={l.people} /></small>{l.reason && <span className="block text-label">{l.reason}</span>}</li>)}</ul>}
    {list.length > 6 && <button type="button" className="btn-ghost btn-sm mt-1" onClick={() => setAll(v => !v)}>{all ? 'Show fewer' : `Show ${list.length - 6} more`}</button>}</section>;
}
interface Settings { reminders: boolean; remindAt: string | null; workEnd: string | null; effective: string | null }
function Reminder({ onClose }: { onClose: () => void }) {
  const { data: s, error } = useApi<Settings>('/api/daily-reports/settings');
  return <FormDialog title="Daily report reminder" subtitle="One reminder inside IGT OS for people who worked and have not confirmed. Never on days off or leave." submit="Save" disabled={!s} onClose={onClose} onSend={f => send('/api/daily-reports/settings', { reminders: f.get('on') === 'yes', remindAt: String(f.get('at') ?? '') || null }, 'PUT')}>
    {!s ? <Loading error={error} what="The reminder" /> : <><Lbl label="Remind people"><select name="on" defaultValue={s.reminders ? 'yes' : 'no'} className={INPUT}><option value="yes">Yes</option><option value="no">No</option></select></Lbl>
      <Lbl label="Time" hint={s.workEnd ? `Empty: the end of the working day, ${s.workEnd}` : 'Empty: no reminder, because the end of the working day is not decided yet'}><input name="at" type="time" defaultValue={s.remindAt ?? ''} className={INPUT} /></Lbl></>}</FormDialog>;
}
/** The day of the team, for department heads, operations and leadership. People are listed by name: this is not a ranking. */
export default function TeamDay() {
  const { user } = useAuth(), today = localDay(), [day, setDay] = useState(today), [open, setOpen] = useState<string | null>(null), [setting, setSetting] = useState(false), { data: t, error, reload } = useApi<Team>(`/api/daily-reports/team?day=${day}`);
  const lead = ['admin', 'super_admin'].includes(user?.role ?? ''), g = t?.digest;
  return <div className="grid grid-cols-1 gap-[18px]">
    <div className="flex flex-wrap items-center justify-between gap-3"><Stepper label="Day" text={day === today ? 'Today' : shortDate(day)} onPrev={() => setDay(addDays(day, -1))} onNext={() => setDay(addDays(day, 1))} next={day < today} />{lead && <button type="button" className="btn-secondary btn-sm" onClick={() => setSetting(true)}>Reminder</button>}</div>
    {!t || !g ? <Panel id="team-day" title="The day"><Loading error={error} reload={reload} what="The team summary" /></Panel> : <>
      <Panel id="team-day" title={t.scope === 'all' ? 'The company’s day' : 'Your department’s day'} subtitle="Read from the records of the day. Things nobody recorded are not in it.">
        <Group title="Blocked" list={g.blocked} empty={t.live ? 'Nothing is blocked.' : 'Nothing was marked blocked.'} /><Group title="Finished" list={g.finished} empty="No task was finished." /><Group title="Sent for review" list={g.submitted} /><Group title="Posts" list={g.posts} /><Group title="Client commitments" list={g.promises} />
      </Panel>
      <Panel id="team-people" title="People" subtitle={[`${g.confirmed} confirmed`, g.open && `${g.open} still open`, g.missing && `${g.missing} not confirmed`, g.away && `${g.away} away`, g.nothing && `${g.nothing} with nothing recorded`].filter(Boolean).join(', ')}>
        <TableBox label="Reports of the day"><table className="ws-table"><thead><tr><th scope="col">Name</th><th scope="col">Report</th><th scope="col">Recorded</th><th scope="col">Note</th></tr></thead><tbody>{t.people.map(p => { const [word, tone] = DAILY[p.state]; return <tr key={p.person.id}>
          <td><button type="button" className="text-left font-medium hover:text-primary" onClick={() => setOpen(p.person.id)}>{p.person.name}</button><small className="block text-label text-text-2">{DEPARTMENT_LABEL[p.person.department ?? ''] ?? ''}</small></td><td><StatusChip tone={tone}>{p.state === 'away' && p.label ? `Away, ${p.label}` : word}</StatusChip></td><td>{inShort(p) || <span className="text-text-2">Nothing</span>}</td><td className="min-w-[12rem] [overflow-wrap:anywhere]">{p.note ?? ''}</td></tr>; })}</tbody></table></TableBox>
      </Panel></>}
    {open && <ReportDialog path={`/api/daily-reports/${open}?day=${day}`} onClose={() => setOpen(null)} />}{setting && <Reminder onClose={() => setSetting(false)} />}
  </div>;
}
/** Command Centre: today in one glance, with the way to the details. */
export function DayDigest() {
  const { data: t, error, reload } = useApi<Team>('/api/daily-reports/team');
  return <Panel id="day-digest" title="Today so far" actions={<PanelLink href="/daily?tab=team">Daily reports</PanelLink>}>
    {!t ? <Loading error={error} reload={reload} what="Today" /> : <><p className="ws-fig"><b>{t.digest.finished.length}</b> {t.digest.finished.length === 1 ? 'task' : 'tasks'} finished, {t.digest.submitted.length} sent for review</p>
      {t.digest.blocked.length > 0 && <ul className="mt-2">{t.digest.blocked.slice(0, 3).map(b => <li key={b.id} className="border-b border-border py-2 last:border-0 [overflow-wrap:anywhere]"><b className="block font-medium">{b.title}</b><small className="block text-label text-warning">Blocked · <People names={b.people} /></small></li>)}</ul>}
      <p className="mt-2 text-label text-text-2">{plural(t.digest.confirmed, 'daily report')} confirmed{t.digest.blocked.length > 3 ? `, ${t.digest.blocked.length} tasks blocked in all` : ''}</p></>}
  </Panel>;
}
