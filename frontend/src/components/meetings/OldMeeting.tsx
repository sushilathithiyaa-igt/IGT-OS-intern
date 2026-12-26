'use client';

import { useApp } from '@/contexts/AppContext';
import { useParams, useRouter } from 'next/navigation';
import { useState, useRef, useEffect } from 'react';
import MeetingQualityBadge from '@/components/ai/MeetingQualityBadge';
import TalkTimeBar from '@/components/ai/TalkTimeBar';
import { ArrowLeft } from 'lucide-react';
import { aiFetch } from '@/lib/aiFetch';
import MeetingProjectLink from '@/components/meetings/MeetingProjectLink';
import RaiseChangeRequest from '@/components/meetings/RaiseChangeRequest';

type Tab = 'overview' | 'decisions' | 'tasks' | 'insights' | 'chat' | 'transcript';

/** Meetings analysed before the inbox existed. */
export default function OldMeeting() {
  const { id } = useParams();
  const { state, createTask, dispatch, showNotice } = useApp();
  const router = useRouter();

  const meeting = state.meetingNotes.find((m: any) => m.id === id);
  const [tab, setTab] = useState<Tab>('overview');

  const [chatMessage, setChatMessage] = useState('');
  const [chatHistory, setChatHistory] = useState<{role: 'user'|'ai', content: string}[]>([]);
  const [isChatting, setIsChatting] = useState(false);
  const scrollRef = useRef<HTMLDivElement>(null);
  const [chatReady, setChatReady] = useState(false);
  useEffect(() => { aiFetch('/api/analyze-meeting').then(r => r.json()).then(x => setChatReady(x.ready === true)).catch(() => {}); }, []);
  const [createdTitles, setCreatedTitles] = useState<Set<string>>(new Set());

  useEffect(() => {
    if (scrollRef.current) {
      scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
    }
  }, [chatHistory]);

  if (!meeting) {
    return (
      <div className="flex flex-col items-center justify-center h-full">
        <h2 className="text-xl font-semibold tracking-tight text-text">Meeting Not Found</h2>
        <button onClick={() => router.push('/meetings')} className="btn-secondary mt-4">Go Back</button>
      </div>
    );
  }

  const { result } = meeting;
  const createdTasks = state.tasks.filter(t => (meeting.tasksCreated || []).includes(t.id));

  const handleChat = async () => {
    if (!chatMessage.trim() || isChatting) return;

    const msg = chatMessage;
    setChatMessage('');
    setChatHistory(prev => [...prev, { role: 'user', content: msg }]);
    setIsChatting(true);

    try {
      const res = await aiFetch('/api/meeting-chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          question: msg,
          transcript: meeting.transcriptSnippet,
          previousMessages: chatHistory.map(h => ({ role: h.role === 'ai' ? 'assistant' : 'user', content: h.content }))
        })
      });

      const data = await res.json();
      if (!res.ok) throw new Error(data.error);

      setChatHistory(prev => [...prev, { role: 'ai', content: data.answer }]);
    } catch (e: any) {
      setChatHistory(prev => [...prev, { role: 'ai', content: `Error: ${e.message}` }]);
    } finally {
      setIsChatting(false);
    }
  };

  const handleCreateTask = async (item: any) => {
    if (!meeting.clientId) { showNotice('This meeting has no client. Add the task on the Tasks page and choose the client there.'); return; }
    const id = await createTask({
      title: item.title,
      description: item.description || '',
      clientId: meeting.clientId,
      category: 'operations' as any,
      assignedTo: [state.currentUserId],
      createdBy: state.currentUserId,
      priority: (item.priority || 'medium') as any,
      status: 'todo',
      deadline: item.deadline || null,
      estimatedHours: 2,
      tags: ['meeting-generated', `meeting-${meeting.id}`],
      projectId: meeting.projectId || undefined,
    } as any);
    if (!id) return; // the reason is on screen; nothing was created
    setCreatedTitles(prev => new Set(prev).add(item.title));
  };

  const TABS: { id: Tab; label: string }[] = [
    { id: 'overview', label: 'Overview' },
    { id: 'decisions', label: `Decisions (${result.decisions?.length || 0})` },
    { id: 'tasks', label: `Tasks (${result.actionItems?.length || 0})` },
    { id: 'insights', label: 'Insights' },
    ...(chatReady ? [{ id: 'chat' as Tab, label: 'AI Chat' }] : []),
    { id: 'transcript', label: 'Transcript' },
  ];

  return (
    <div className="max-w-4xl mx-auto h-full overflow-y-auto p-4">
      <button onClick={() => router.push('/meetings')} className="btn-ghost !min-h-0 !px-2 !py-1 !text-[12px] mb-4 -ml-2">
        <ArrowLeft aria-hidden="true" className="w-3.5 h-3.5" /> Back to Meetings
      </button>

      <h1 className="page-title mb-1 text-text">
        {result.meetingMeta?.title || meeting.title || 'Meeting Notes'}
      </h1>
      <p className="text-sm mb-6 text-text-2 tabular-nums">
        {result.meetingMeta?.clientName && <span>{result.meetingMeta.clientName} · </span>}
        {result.meetingMeta?.date && new Date(result.meetingMeta.date).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' })}
        {result.meetingMeta?.durationMinutes && ` · ${result.meetingMeta.durationMinutes}m`}
      </p>
      <div className="mb-5">
        <MeetingProjectLink
          meetingId={meeting.id}
          clientId={meeting.clientId}
          projectId={meeting.projectId || null}
          onChanged={pid => dispatch({ type: 'ADD_MEETING_NOTE', payload: { ...meeting, projectId: pid } })}
        />
      </div>

      <div role="tablist" aria-label="Meeting sections" className="seg mb-6">
        {TABS.map(t => (
          <button
            key={t.id}
            onClick={() => setTab(t.id)}
            role="tab"
            aria-selected={tab === t.id}
            className="px-3 py-2 rounded-md text-[12px] font-semibold transition-colors"
            style={{
              background: tab === t.id ? 'var(--c-surface)' : 'transparent',
              color: tab === t.id ? 'var(--c-text)' : 'var(--c-text-2)',
              boxShadow: tab === t.id ? 'var(--shadow-card)' : 'none',
            }}
          >
            {t.label}
          </button>
        ))}
      </div>

      {tab === 'overview' && (
        <div className="space-y-5">
          <MeetingQualityBadge quality={result.meetingQuality} />

          <div className="rounded-lg p-5 bg-surface border border-border">
            <h3 className="text-[13px] font-semibold mb-4 text-text-2">Talk Time Breakdown</h3>
            <TalkTimeBar
              participants={result.talkTime.participants}
              clientTalkPercent={result.talkTime.clientTalkPercent}
              invictusTalkPercent={result.talkTime.invictusTalkPercent}
              conversationBalance={result.talkTime.conversationBalance}
              balanceNote={result.talkTime.balanceNote}
            />
          </div>

          {result.summary && (
            <div className="rounded-lg p-5 bg-surface border border-border">
              <h3 className="text-[14px] font-semibold mb-2 text-text">Summary</h3>
              <p className="text-[13px] leading-relaxed text-text-2">{result.summary}</p>
            </div>
          )}

          {result.keyPoints && result.keyPoints.length > 0 && (
            <div className="rounded-lg p-5 bg-surface border border-border">
              <h3 className="text-[14px] font-semibold mb-3 text-text">Key Takeaways</h3>
              <ul className="space-y-2">
                {result.keyPoints.map((kp: any, i: any) => (
                  <li key={i} className="text-[13px] flex items-start gap-2 text-text-2">
                    <span aria-hidden="true" className="text-primary">•</span> {kp}
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>
      )}

      {tab === 'decisions' && (
        <div className="space-y-3">
          {(!result.decisions || result.decisions.length === 0) ? (
            <div className="text-center py-12 rounded-lg bg-surface border border-border">
              <p className="text-text-2">No decisions extracted from this transcript.</p>
            </div>
          ) : result.decisions.map((d: any, i: any) => (
            <div key={i} className="rounded-lg p-4" style={{ background: 'var(--c-surface)', border: `1px solid ${d.isBinding ? 'var(--c-success)' : 'var(--c-border)'}` }}>
              <div className="flex items-start justify-between gap-3 mb-2">
                <p className="text-[14px] font-semibold text-text">{d.decision}</p>
                <span className={`flex-shrink-0 text-[11px] font-semibold px-2 py-0.5 rounded-sm ${d.isBinding ? 'bg-success-soft text-success' : 'bg-surface-3 text-text-2'}`}>
                  {d.isBinding ? '✓ Binding' : 'Non-binding'}
                </span>
              </div>
              {d.decidedBy && <p className="text-[12px] mb-2 text-text-3">Decided by: {d.decidedBy}</p>}
              {meeting.projectId && meeting.clientId && (
                <div className="mb-2"><RaiseChangeRequest clientId={meeting.clientId} projectId={meeting.projectId} meetingId={meeting.id} title={d.decision} description={`${d.decision}${d.sourceQuote ? ` — "${d.sourceQuote}"` : ''}`} requestedBy={d.decidedBy} /></div>
              )}
              {d.sourceQuote && (
                <blockquote className="text-[12px] italic px-3 py-2 rounded-md mt-2 text-text-2 bg-surface-2 border-l-[3px] border-l-[var(--c-border-strong)]">
                  &quot;{d.sourceQuote}&quot;
                </blockquote>
              )}
            </div>
          ))}
        </div>
      )}

      {tab === 'tasks' && (
        <div className="space-y-5">
          {createdTasks.length > 0 && (
            <div>
              <h3 className="text-[13px] font-semibold mb-3 text-text-2">Created Tasks ({createdTasks.length})</h3>
              <div className="space-y-2">
                {createdTasks.map(t => (
                  <div key={t.id} className="rounded-lg p-3 flex items-center justify-between bg-surface border border-border">
                    <span className="text-[13px] text-text">{t.title}</span>
                    <span className="text-meta font-semibold px-2 py-0.5 rounded-sm bg-surface-3 text-text-2">{t.status}</span>
                  </div>
                ))}
              </div>
            </div>
          )}

          <div>
            <h3 className="text-[13px] font-semibold mb-3 text-text-2">Action Items ({result.actionItems?.length || 0})</h3>
            {(!result.actionItems || result.actionItems.length === 0) ? (
              <div className="text-center py-12 rounded-lg bg-surface border border-border">
                <p className="text-text-2">No action items detected in this meeting.</p>
              </div>
            ) : result.actionItems.map((item: any, i: any) => {
              const alreadyCreated = createdTitles.has(item.title) || createdTasks.some(t => t.title === item.title);
              return (
                <div key={i} className="rounded-lg p-3 flex items-center justify-between gap-3 mb-2 bg-surface border border-border">
                  <div>
                    <p className="text-[13px] font-medium text-text">{item.title}</p>
                    <span className="text-meta font-semibold px-1.5 py-0.5 rounded-sm bg-warning-soft text-warning">{item.priority}</span>
                    {meeting.projectId && meeting.clientId && (
                      <div className="mt-2"><RaiseChangeRequest clientId={meeting.clientId} projectId={meeting.projectId} meetingId={meeting.id} title={item.title} description={`${item.title}${item.description ? ` — ${item.description}` : ''}`} requestedBy={item.owner} /></div>
                    )}
                  </div>
                  <button
                    onClick={() => handleCreateTask(item)}
                    disabled={alreadyCreated}
                    className="btn-secondary !min-h-0 !py-1.5 !px-3 !text-[12px]"
                  >
                    {alreadyCreated ? '✓ Created' : '+ Create Task'}
                  </button>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {tab === 'insights' && (
        <div className="space-y-5">
          {result.projectInsights && (
            <div className="rounded-lg p-5 bg-surface border border-primary/40">
              <h3 className="text-[14px] font-semibold mb-2 text-primary">Project Management Insights</h3>
              <p className="text-[13px] leading-relaxed whitespace-pre-wrap text-text-2">{result.projectInsights}</p>
            </div>
          )}
          {result.salesInsights && (
            <div className="rounded-lg p-5 bg-surface border border-warning/40">
              <h3 className="text-[14px] font-semibold mb-2 text-warning">Sales Insights</h3>
              <p className="text-[13px] leading-relaxed whitespace-pre-wrap text-text-2">{result.salesInsights}</p>
            </div>
          )}
          {result.aiInsights && (
            <div className="rounded-lg p-5 bg-surface border border-info/40">
              <h3 className="text-[14px] font-semibold mb-2 text-info">Technical / AI Insights</h3>
              <p className="text-[13px] leading-relaxed whitespace-pre-wrap text-text-2">{result.aiInsights}</p>
            </div>
          )}
          {result.roleInsights && (
            <div className="rounded-lg p-5 bg-surface border border-border">
              <h3 className="text-[14px] font-semibold mb-2 text-text">General Role Insights</h3>
              <p className="text-[13px] leading-relaxed whitespace-pre-wrap text-text-2">{result.roleInsights}</p>
            </div>
          )}
          {!result.projectInsights && !result.salesInsights && !result.aiInsights && !result.roleInsights && (
            <div className="text-center py-12 rounded-lg bg-surface border border-border">
              <p className="text-text-2">No deep insights generated for this lens.</p>
            </div>
          )}
        </div>
      )}

      {tab === 'chat' && (
        <div className="flex flex-col rounded-lg border border-border overflow-hidden bg-surface h-[500px]">
          <div className="p-4 border-b border-border bg-surface-2">
            <h3 className="font-semibold flex items-center gap-2 text-text">
              <span aria-hidden="true" className="material-symbols-outlined text-primary">smart_toy</span> Chat with Meeting
            </h3>
            <p className="text-xs mt-1 text-text-3">Ask questions about this specific meeting.</p>
          </div>

          <div className="flex-1 overflow-y-auto p-4 space-y-4" ref={scrollRef}>
            {chatHistory.length === 0 ? (
              <p className="text-sm text-center mt-10 text-text-3">Say "What were the key objections?" or "Did we promise a deadline?"</p>
            ) : (
              chatHistory.map((msg, i) => (
                <div key={i} className={`flex ${msg.role === 'user' ? 'justify-end' : 'justify-start'}`}>
                  <div className={`p-3 rounded-lg max-w-[85%] text-sm ${msg.role === 'user' ? 'bg-primary text-on-primary rounded-br-none' : 'bg-surface-2 text-text rounded-bl-none'}`}>
                    {msg.content}
                  </div>
                </div>
              ))
            )}
            {isChatting && (
              <div className="flex justify-start">
                <div role="status" className="p-3 rounded-lg text-xs animate-pulse rounded-bl-none bg-surface-2 text-text-2">Thinking...</div>
              </div>
            )}
          </div>

          <div className="p-3 border-t border-border">
            <div className="relative">
              <input
                type="text"
                value={chatMessage}
                onChange={e => setChatMessage(e.target.value)}
                onKeyDown={e => e.key === 'Enter' && handleChat()}
                placeholder="Ask a question..."
                aria-label="Ask a question about this meeting"
                className="input-base !py-3 !pl-4 !pr-12"
              />
              <button onClick={handleChat} disabled={isChatting || !chatMessage.trim()} aria-label="Send question" className="absolute right-2 top-1/2 -translate-y-1/2 text-primary p-2 rounded-sm disabled:opacity-50 hover:bg-primary-soft">
                <span aria-hidden="true" className="material-symbols-outlined text-xl">send</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {tab === 'transcript' && (
        <div className="rounded-lg p-5 bg-surface border border-border">
          <pre className="text-[13px] whitespace-pre-wrap leading-relaxed text-text-2 font-[inherit]">
            {meeting.transcriptSnippet || 'No transcript available.'}
          </pre>
        </div>
      )}
    </div>
  );
}
