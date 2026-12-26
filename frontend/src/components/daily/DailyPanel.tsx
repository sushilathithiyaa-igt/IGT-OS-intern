'use client';

import { useEffect, useRef, useState } from 'react';
import { Loading } from '@/components/hr/shared';
import Panel, { PanelLink } from '@/components/ui/Panel';
import StatusChip from '@/components/ui/StatusChip';
import { countsOf, DAILY, inShort, type Report } from '@/lib/daily';
import { shortDate } from '@/lib/format';
import { useApi } from '@/lib/useApi';
import ReportDialog from './ReportDialog';

/** My Day: the report writes itself from the work; the person looks at it once and confirms. `mark` changes when the person's tasks change. */
export default function DailyPanel({ mark }: { mark: string }) {
  const { data: r, error, reload } = useApi<Report>('/api/daily-reports/me'), [open, setOpen] = useState<string | null>(null);
  const seen = useRef(mark);
  useEffect(() => { if (seen.current !== mark) { seen.current = mark; reload(); } }, [mark, reload]);
  if (!r) return <Panel id="daily" title="Daily report"><Loading error={error} reload={reload} what="Your daily report" /></Panel>;
  const [word, tone] = DAILY[r.state];
  return <Panel id="daily" title="Daily report" actions={<PanelLink href="/daily">All days</PanelLink>}>
    <p>{inShort(countsOf(r.facts)) || 'Nothing is recorded yet today. It fills itself as you work.'}</p>
    <div className="mt-3 flex flex-wrap items-center gap-2"><button type="button" className="btn-secondary btn-sm" onClick={() => setOpen(r.day)}>{r.state === 'confirmed' ? 'Open' : 'Check and confirm'}</button>{r.state !== 'draft' && <StatusChip tone={tone}>{word}</StatusChip>}</div>
    {r.earlier && <p className="mt-3 text-label"><button type="button" className="font-medium text-warning underline-offset-2 hover:underline" onClick={() => setOpen(r.earlier!)}>{shortDate(r.earlier)} is not confirmed yet</button></p>}
    {open && <ReportDialog path={`/api/daily-reports/me?day=${open}`} onClose={() => setOpen(null)} onChanged={reload} />}
  </Panel>;
}
