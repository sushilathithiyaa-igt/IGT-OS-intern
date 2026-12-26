'use client';

import Link from 'next/link';
import { FormEvent, useEffect, useRef, useState } from 'react';
import { Send } from 'lucide-react';
import PersonField from '@/components/access/PersonField';
import { FormDialog, INPUT, Lbl } from '@/components/hr/shared';
import { field } from '@/components/register/RecordParts';
import PageHeader from '@/components/ui/PageHeader';
import Panel from '@/components/ui/Panel';
import { useApp } from '@/contexts/AppContext';
import { useAuth } from '@/contexts/AuthContext';
import { aiFetch } from '@/lib/aiFetch';
import { selectableClients } from '@/lib/clientEngagement';
import { CATEGORY_LABELS } from '@/lib/data';
import { clockTime, openTask } from '@/lib/format';
import { problem, send } from '@/lib/hr';

interface Form { title: string; clientId: string | null; assignedTo: string | null; candidates: { id: string; name: string }[]; dueOn: string | null; dueSaid: string | null }
interface Answer { title: string; lines: { text: string; sub: string | null; href: string; taskId?: string }[]; more: number; empty: string; source: string; asOf: string; form?: Form }
type Turn = { q: string; a?: Answer; bad?: string; made?: string; ai?: string; aiBad?: string };
const TRY = ['What is late?', 'What waits for my decision?', 'What is due today?', 'Open commitments to clients'];

/** Cortex answers from records this person may open and links to each source. It makes nothing by itself: a new task is a filled-in form. An outside AI is asked only when somebody turns it on and presses the button. */
export default function CortexPage() {
  const { reloadData } = useApp(), { user } = useAuth(), [text, setText] = useState(''), [turns, setTurns] = useState<Turn[]>([]), [busy, setBusy] = useState(false), [form, setForm] = useState<{ n: number; f: Form } | null>(null), [aiReady, setAiReady] = useState(false), started = useRef(false);
  const put = (n: number, more: Partial<Turn>) => setTurns(t => t.map((x, i) => (i === n ? { ...x, ...more } : x)));
  const ask = async (q: string) => { if (!q.trim() || busy) return; const n = turns.length; setText(''); setBusy(true); setTurns(t => [...t, { q: q.trim() }]); try { const a = await send<Answer>('/api/cortex/ask', { question: q.trim() }); put(n, { a }); if (a.form) setForm({ n, f: a.form }); } catch (e) { put(n, { bad: problem(e) }); } finally { setBusy(false); } };
  const askAi = async (n: number) => { setBusy(true); try { const r = await aiFetch('/api/cortex-chat', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ messages: [{ role: 'user', content: turns[n].q }] }) }), out = await r.json(); if (!r.ok) throw new Error(out.error); put(n, { ai: out.reply, aiBad: undefined }); } catch (e) { put(n, { aiBad: (e as Error).message }); } finally { setBusy(false); } };
  // A question typed on the Command Centre arrives through this tab's session storage
  useEffect(() => { if (started.current || !user) return; started.current = true; aiFetch('/api/cortex-chat').then(r => r.json()).then(x => setAiReady(x.ready === true)).catch(() => {}); const q = sessionStorage.getItem('cortex-question'); sessionStorage.removeItem('cortex-question'); if (q) void ask(q); });
  return <div className="ws"><PageHeader title="Cortex" subtitle="Ask about work, clients, commitments, approvals and documents. You get only what you may open yourself." />
    <form className="mb-4 flex items-end gap-2" onSubmit={(e: FormEvent) => { e.preventDefault(); void ask(text); }}><label className="sr-only" htmlFor="cortex-q">Your question</label><textarea id="cortex-q" rows={1} maxLength={500} value={text} onChange={e => setText(e.target.value)} onKeyDown={e => { if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); void ask(text); } }} placeholder="Ask about work, a client or a document" className="input-base min-h-11 flex-1 resize-none" /><button type="submit" className="btn-primary" disabled={!text.trim() || busy} aria-label="Ask"><Send aria-hidden className="h-4 w-4" /></button></form>
    <div role="log" aria-label="Answers" aria-live="polite" className="grid gap-4">
      {!turns.length && <Panel title="Try one of these"><div className="flex flex-wrap gap-2">{TRY.map(q => <button key={q} type="button" className="btn-secondary btn-sm" onClick={() => ask(q)}>{q}</button>)}</div><p className="mt-3 text-text-2">You can also write “Create a task for Isha to cut the reel by Friday”.</p></Panel>}
      {turns.map((t, n) => [t, n] as const).reverse().map(([t, n]) => <Panel key={n} id={`answer-${n}`} title={t.q}>{t.bad ? <p role="alert" className="mt-2 text-error">{t.bad}</p> : !t.a ? <p className="text-text-2">Looking…</p> : <div>
        <h3 className="font-medium">{t.a.title}{t.a.lines.length > 0 && ` (${t.a.lines.length + t.a.more})`}</h3>{t.a.form ? <div className="mt-2 flex flex-wrap items-center gap-3">{t.made ? <><p className="text-success">Task created.</p><button type="button" className="btn-secondary btn-sm" onClick={() => openTask(t.made!)}>Open it</button></> : <><p className="text-text-2">{t.a.empty}</p><button type="button" className="btn-primary btn-sm" onClick={() => setForm({ n, f: t.a!.form! })}>Check the task</button></>}</div>
          : !t.a.lines.length ? <p className="mt-1 text-text-2">{t.a.empty}</p> : <ul className="mt-1">{t.a.lines.map((l, i) => <li key={i} className="border-b border-border py-2 last:border-0 [overflow-wrap:anywhere]">{l.taskId ? <button type="button" className="text-left font-medium underline-offset-2 hover:underline" onClick={() => openTask(l.taskId!)}>{l.text}</button> : <Link className="font-medium underline-offset-2 hover:underline" href={l.href}>{l.text}</Link>}{l.sub && <small className="block text-label text-text-2">{l.sub}</small>}</li>)}</ul>}{t.a.more > 0 && <p className="mt-2 text-text-2">and {t.a.more} more</p>}
        <p className="mt-3 text-label text-text-2">From: {t.a.source}, {clockTime(t.a.asOf)}. No AI was used.</p>
        {t.ai ? <div className="mt-3 border-t border-border pt-3"><h3 className="font-medium">Answer of the AI</h3><p className="mt-1 whitespace-pre-wrap [overflow-wrap:anywhere]">{t.ai}</p><p className="mt-2 text-label text-text-2">Written by an outside AI from your records. It can be wrong: check the source.</p></div> : aiReady && !t.a.form && <button type="button" className="btn-secondary btn-sm mt-3" disabled={busy} onClick={() => askAi(n)}>Ask the AI too</button>}{t.aiBad && <p role="alert" className="mt-2 text-error">{t.aiBad}</p>}</div>}</Panel>)}</div>
    {form && <TaskForm f={form.f} onClose={() => setForm(null)} onDone={async id => { put(form.n, { made: id }); await reloadData(); }} />}</div>;
}
function TaskForm({ f, onClose, onDone }: { f: Form; onClose: () => void; onDone: (id: string) => void }) {
  const { state } = useApp(), { user } = useAuth(), clients = selectableClients(state.clients, user);
  return <FormDialog title="Check the task" subtitle="It is created only when you press the button." submit="Create task" onClose={onClose} onSend={async d => onDone((await send<{ id: string }>('/api/tasks', { title: field(d, 'title'), clientId: field(d, 'clientId'), assignedTo: [field(d, 'whoId')], deadline: field(d, 'day'), category: field(d, 'category'), priority: 'medium' })).id)}>
    <Lbl label="What" wide><input name="title" required maxLength={200} defaultValue={f.title} className={INPUT} data-autofocus /></Lbl><Lbl label="Client"><select name="clientId" required defaultValue={clients.some(c => c.id === f.clientId) ? f.clientId! : ''} className={INPUT}><option value="">Choose</option>{clients.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}</select></Lbl><PersonField name="who" label="Who does it" id={f.assignedTo ?? ''} hint={!f.assignedTo && f.candidates.length ? `Could be: ${f.candidates.map(c => c.name).join(', ')}` : undefined} required />
    <Lbl label="Until" hint={f.dueSaid ? `You wrote “${f.dueSaid}”` : undefined}><input name="day" type="date" required defaultValue={f.dueOn ?? ''} className={INPUT} /></Lbl><Lbl label="Kind of work"><select name="category" required defaultValue="" className={INPUT}><option value="">Choose</option>{Object.entries(CATEGORY_LABELS).map(([k, w]) => <option key={k} value={k}>{w}</option>)}</select></Lbl></FormDialog>;
}
