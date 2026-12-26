'use client';

import { useState } from 'react';
import Panel from '@/components/ui/Panel';
import { useConfirm } from '@/contexts/ConfirmContext';
import { clockTime } from '@/lib/format';
import { problem, send } from '@/lib/hr';
import { useApi } from '@/lib/useApi';

/** The person's own Discord account. Shown only when the company has connected Discord. */
export default function MyDiscord() {
  const { data, reload } = useApi<{ ready: boolean; since: string | null }>('/api/connections/discord/me'), confirm = useConfirm(), [code, setCode] = useState<{ code: string; expiresAt: string } | null>(null), [bad, setBad] = useState<string | null>(null), [busy, setBusy] = useState(false);
  const run = async (work: () => Promise<unknown>) => { setBusy(true); setBad(null); try { await work(); } catch (e) { setBad(problem(e)); } finally { setBusy(false); } };
  if (!data || (!data.ready && !data.since)) return null;
  return <Panel id="my-discord" title="Discord" subtitle="Ask for your own work with /igt today, /igt late and /igt waiting. Only you see the answer.">
    <p>{data.since ? 'Your Discord account is linked.' : 'Your Discord account is not linked.'}</p>
    {code && <p className="mt-2">Type <b className="font-medium">/igt link {code.code}</b> in the server of the company, before {clockTime(code.expiresAt)}. Give the code to nobody. <button type="button" className="btn-ghost btn-sm" onClick={() => { setCode(null); reload(); }}>I have done it</button></p>}
    <div className="mt-3 flex flex-wrap gap-2">{data.ready && <button type="button" className="btn-secondary btn-sm" disabled={busy} onClick={() => run(async () => setCode(await send('/api/connections/discord/code')))}>{data.since ? 'Link another account' : 'Get a code'}</button>}
      {data.since && <button type="button" className="btn-ghost btn-sm" disabled={busy} onClick={async () => { if (await confirm('Unlink your Discord account?', { confirmLabel: 'Unlink' })) await run(async () => { await send('/api/connections/discord/unlink'); setCode(null); reload(); }); }}>Unlink</button>}</div>
    {bad && <p role="alert" className="mt-2 text-error">{bad}</p>}
  </Panel>;
}
