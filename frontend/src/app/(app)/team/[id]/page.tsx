'use client';
import { isOverdue as taskIsOverdue, localDay, dayOf, calendarDay } from '@/lib/taskDates';
import { useState, use, useRef, useEffect } from 'react';
import PageHeader from '@/components/ui/PageHeader';
import { DEPARTMENT_LABEL } from '@/lib/adminApi';
import { seesWorkOf } from '@/lib/taskRights';
import { escapeHtml } from '@/lib/safeText';
import { useApp } from '@/contexts/AppContext';
import { useRouter } from 'next/navigation';
import { Mail, Briefcase, Target, Clock, Calendar, ArrowLeft, CheckCircle2, TrendingUp, BarChart3, Zap, AlertCircle, Send } from 'lucide-react';
import TaskDrawer from '@/components/tasks/TaskDrawer';
import { Task, Client, TeamMember, CATEGORY_LABELS } from '@/lib/data';

// ──────────────────────────────────────────────────────────────
// AI ENGINE — reads real task data, generates contextual answers
// ──────────────────────────────────────────────────────────────

function computeMemberAnalytics(member: TeamMember, tasks: Task[], clients: Client[], meetings: any[]) {
  const memberTasks = tasks.filter(t => t.assignedTo.includes(member.id));
  const totalLogged = memberTasks.reduce((acc, t) => acc + (t.loggedMinutes || 0), 0);
  const totalEstimated = memberTasks.reduce((acc, t) => acc + (t.estimatedHours || 0) * 60, 0);
  // Only tasks with a real estimate are comparable — mixing in unestimated tasks would
  // inflate totalLogged without a matching totalEstimated contribution and skew the ratio.
  const estimatedTasks = memberTasks.filter(t => (t.estimatedHours || 0) > 0);
  const estimatedLogged = estimatedTasks.reduce((acc, t) => acc + (t.loggedMinutes || 0), 0);
  const estimatedTotal = estimatedTasks.reduce((acc, t) => acc + (t.estimatedHours || 0) * 60, 0);
  const efficiency = estimatedTotal > 0 ? Math.round((estimatedLogged / estimatedTotal) * 100) : null;

  // By category
  const byCategory: Record<string, { count: number; minutes: number; estimatedMins: number }> = {};
  memberTasks.forEach(t => {
    if (!byCategory[t.category]) byCategory[t.category] = { count: 0, minutes: 0, estimatedMins: 0 };
    byCategory[t.category].count += 1;
    byCategory[t.category].minutes += t.loggedMinutes || 0;
    byCategory[t.category].estimatedMins += (t.estimatedHours || 0) * 60;
  });

  // By client
  const byClient: Record<string, { name: string; minutes: number; count: number }> = {};
  memberTasks.forEach(t => {
    const c = clients.find(cl => cl.id === t.clientId);
    if (!c) return;
    if (!byClient[t.clientId]) byClient[t.clientId] = { name: c.name, minutes: 0, count: 0 };
    byClient[t.clientId].minutes += t.loggedMinutes || 0;
    byClient[t.clientId].count += 1;
  });

  // Overrun tasks
  const overrunTasks = memberTasks.filter(
    t => t.estimatedHours > 0 && (t.loggedMinutes || 0) > t.estimatedHours * 60 * 1.2
  );

  // Done vs total
  const doneTasks = memberTasks.filter(t => t.status === 'done');

  // 30-day and 7-day
  const now = new Date();
  const ago30 = new Date(now); ago30.setDate(ago30.getDate() - 30);
  const ago7 = new Date(now); ago7.setDate(ago7.getDate() - 7);
  const done30 = memberTasks.filter(t => t.status === 'done' && new Date(t.updatedAt) > ago30);
  const done7 = memberTasks.filter(t => t.status === 'done' && new Date(t.updatedAt) > ago7);


  // Meetings
  const memberMeetings = meetings.filter(m => m.speakerAnalytics?.some((sa: any) => sa.userId === member.id));
  const totalMeetingMins = memberMeetings.reduce((acc, m) => acc + m.duration, 0);
  const avgSpeakerShare = memberMeetings.length > 0
    ? Math.round(memberMeetings.reduce((acc, m) => {
        const share = m.speakerAnalytics?.find((sa: any) => sa.userId === member.id)?.percentage || 0;
        return acc + share;
      }, 0) / memberMeetings.length)
    : 0;

  return { memberTasks, totalLogged, totalEstimated, efficiency, byCategory, byClient, overrunTasks, doneTasks, done30, done7, memberMeetings, totalMeetingMins, avgSpeakerShare };
}

function generateAIResponse(
  query: string,
  member: TeamMember,
  tasks: Task[],
  clients: Client[],
  meetings: any[]
): string {
  const q = query.toLowerCase();
  const a = computeMemberAnalytics(member, tasks, clients, meetings);
  const name = member.name.split(' ')[0];
  const hrs = Math.round(a.totalLogged / 60);
  const estHrs = Math.round(a.totalEstimated / 60);

  // Efficiency / overview
  if (q.includes('efficient') || q.includes('efficiency') || q.includes('how is') || q.includes('overview') || q.includes('summary')) {
    const emoji = a.efficiency === null ? '⚪' : a.efficiency <= 85 ? '🟢' : a.efficiency <= 110 ? '🟡' : '🔴';
    const efficiencyLine = a.efficiency === null
      ? `• **Efficiency:** — (no estimated tasks logged yet)\n`
      : `• **Efficiency:** ${a.efficiency}% ${a.efficiency <= 100 ? '(on track ✅)' : '(over estimated ⚠️)'}\n`;
    return `${emoji} **${name}'s Efficiency Report**\n\n` +
      `• **Total tasks:** ${a.memberTasks.length} (${a.doneTasks.length} done)\n` +
      `• **Hours logged:** ${hrs}h vs ${estHrs}h estimated\n` +
      efficiencyLine +
      `• **Last 7 days:** ${a.done7.length} tasks done\n` +
      `• **Last 30 days:** ${a.done30.length} tasks done\n\n` +
      (a.overrunTasks.length > 0
        ? `⚠️ ${a.overrunTasks.length} task(s) overran estimates significantly. Check the "overrun" analysis for details.`
        : `✅ No significant overruns detected.`);
  }

  // Category breakdown
  if (q.includes('category') || q.includes('type') || q.includes('what kind') || q.includes('breakdown')) {
    const sorted = Object.entries(a.byCategory)
      .sort((x, y) => y[1].minutes - x[1].minutes)
      .slice(0, 5);
    if (sorted.length === 0) return `No task data found for ${name} yet.`;
    const lines = sorted.map(([cat, d]) => {
      const avgMins = d.count > 0 ? Math.round(d.minutes / d.count) : 0;
      return `• **${CATEGORY_LABELS[cat as keyof typeof CATEGORY_LABELS] || cat}** — ${d.count} tasks, avg ${Math.round(avgMins / 60)}h ${avgMins % 60}m each`;
    });
    return `📊 **Task Category Breakdown for ${name}:**\n\n${lines.join('\n')}\n\n` +
      `Top category: **${CATEGORY_LABELS[sorted[0][0] as keyof typeof CATEGORY_LABELS] || sorted[0][0]}** (${sorted[0][1].count} tasks)`;
  }

  // Client breakdown
  if (q.includes('client') || q.includes('account') || q.includes('who takes') || q.includes('which client')) {
    const sorted = Object.entries(a.byClient)
      .sort((x, y) => y[1].minutes - x[1].minutes)
      .slice(0, 5);
    if (sorted.length === 0) return `No client data for ${name} yet.`;
    const lines = sorted.map(([, d]) => {
      return `• **${d.name}** — ${Math.round(d.minutes / 60)}h logged across ${d.count} tasks`;
    });
    return `👥 **Client Hour Distribution for ${name}:**\n\n${lines.join('\n')}\n\n` +
      `Most hours spent on: **${sorted[0][1].name}** (${Math.round(sorted[0][1].minutes / 60)}h)`;
  }

  // Overrun / waste
  if (q.includes('overrun') || q.includes('wasted') || q.includes('waste') || q.includes('over') || q.includes('delay')) {
    if (a.overrunTasks.length === 0) {
      return `✅ Great news — ${name} has no tasks that overran estimates by more than 20%. Time is well controlled.`;
    }
    const lines = a.overrunTasks.slice(0, 5).map(t => {
      const diff = Math.round(((t.loggedMinutes || 0) - t.estimatedHours * 60) / 60);
      const client = clients.find(c => c.id === t.clientId);
      return `• **${t.title}** (${client?.code || '?'}) — +${diff}h over estimate`;
    });
    const totalWasted = a.overrunTasks.reduce((acc, t) => {
      return acc + Math.max(0, (t.loggedMinutes || 0) - t.estimatedHours * 60);
    }, 0);
    return `⚠️ **Overrun Analysis for ${name}:**\n\n${lines.join('\n')}\n\n` +
      `Total excess time: **${Math.round(totalWasted / 60)}h** across ${a.overrunTasks.length} tasks.`;
  }

  if (/cost|price|salary|charge|billing|profit/.test(q)) return 'Salary and cost figures are not stored in IGT OS, so no estimate is shown.';

  // Meetings / Speaking
  if (q.includes('meeting') || q.includes('speak') || q.includes('share') || q.includes('participation')) {
    if (a.memberMeetings.length === 0) {
      return `${name} hasn't attended any recorded meetings yet.`;
    }
    const lines = a.memberMeetings.slice(0, 5).map(m => {
      const share = m.speakerAnalytics?.find((sa: any) => sa.userId === member.id)?.percentage || 0;
      return `• **${m.title}**: ${share}% speaking share`;
    });
    return `🎙️ **Meeting Participation for ${name}:**\n\n` +
      `• **Total meetings:** ${a.memberMeetings.length}\n` +
      `• **Avg speaking share:** ${a.avgSpeakerShare}%\n\n` +
      `Recent meetings:\n${lines.join('\n')}\n\n` +
      (a.avgSpeakerShare < 15 
        ? `💡 ${name} tends to be quiet in meetings. Consider asking them for more input.`
        : `💡 ${name} participates well in meetings.`);
  }

  // Automation / time saving
  if (q.includes('automat') || q.includes('save') || q.includes('faster') || q.includes('ai') || q.includes('improve')) {
    const topCat = Object.entries(a.byCategory).sort((x, y) => y[1].minutes - x[1].minutes)[0];
    const catName = topCat ? (CATEGORY_LABELS[topCat[0] as keyof typeof CATEGORY_LABELS] || topCat[0]) : 'their main category';
    const potentialSavingMins = topCat ? Math.round(topCat[1].minutes * 0.25) : 0;
    return `🤖 **Automation Opportunity Analysis:**\n\n` +
      `${name} spends the most time on **${catName}** tasks (${Math.round((topCat?.[1].minutes || 0) / 60)}h total).\n\n` +
      `• A 25% automation gain in repetitive sub-tasks could save **${Math.round(potentialSavingMins / 60)}h/month**\n` +
      `• This capacity could be used for higher-value tasks or new clients\n\n` +
      `💡 Recommendation: Identify the 3 most repetitive sub-tasks in ${catName} and template them.`;
  }

  // Default / fallback
  return `I can analyze **${name}'s** data on:\n\n` +
    `• Efficiency & time utilization\n` +
    `• Task breakdown by category\n` +
    `• Which clients take the most time\n` +
    `• Overruns and wasted hours\n` +
    `• Meeting participation and speaking share\n` +
    `• Automation savings potential\n\n` +
    `Try asking: *"Which client takes the most hours?"* or *"What tasks overran?"*`;
}

const QUICK_QUESTIONS = [
  'Show efficiency overview',
  'Which client takes most hours?',
  'Break down by category',
  'What tasks overran?',
  'Automation savings estimate',
];

// ──────────────────────────────────────────────────────────────
// MAIN PAGE
// ──────────────────────────────────────────────────────────────

export default function TeamMemberPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const { state } = useApp();
  const router = useRouter();

  const [selectedTaskId, setSelectedTaskId] = useState<string | null>(null);
  const [memberView, setMemberView] = useState<'overview' | 'calendar' | 'gantt' | 'list'>('overview');
  const [currentMonth, setCurrentMonth] = useState(new Date());
  const [aiInput, setAiInput] = useState('');
  const [isAiTyping, setIsAiTyping] = useState(false);
  const chatEndRef = useRef<HTMLDivElement>(null);

  const member = state.teamMembers.find(m => m.id === id);

  const initMessage = member
    ? `Hi! I'm analyzing **${member.name.split(' ')[0]}'s** workspace. Ask me about their efficiency, which clients take the most time, or automation opportunities.`
    : 'Loading member data…';

  const [aiChat, setAiChat] = useState<{ role: 'ai' | 'user'; text: string }[]>([
    { role: 'ai', text: initMessage },
  ]);

  useEffect(() => {
    chatEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [aiChat]);

  if (!member) {
    return (
      <div className="flex-1 flex items-center justify-center h-full">
        <div className="text-center">
          <h2 className="text-xl font-semibold text-text mb-2">Member not found</h2>
          <button onClick={() => router.push('/team')} className="btn-primary">Back to Team</button>
        </div>
      </div>
    );
  }

  if (!seesWorkOf(state.teamMembers.find(m => m.id === state.currentUserId), member)) return (
    <div className="flex flex-col gap-4 pb-10">
      <PageHeader title={member.name} subtitle={[member.title, DEPARTMENT_LABEL[member.departmentKey ?? '']].filter(Boolean).join(' · ') || 'Title not confirmed'} actions={<button type="button" onClick={() => router.push('/team')} className="btn-secondary">Back to team</button>} />
      <p className="card p-6 text-text-2">Their tasks and hours are visible to them, their department head and operations.</p>
    </div>
  );

  const analytics = computeMemberAnalytics(member, state.tasks, state.clients, state.meetings);
  const { memberTasks, totalLogged, efficiency, done30, done7, doneTasks, overrunTasks, memberMeetings, totalMeetingMins, avgSpeakerShare } = analytics;
  const totalHrs = Math.round(totalLogged / 60);
  const activeTasks = memberTasks.filter(t => t.status !== 'done');
  const completedTasks = memberTasks.filter(t => t.status === 'done').sort((a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime());

  const handleAiSubmit = (query: string) => {
    const q = query.trim();
    if (!q) return;
    setAiChat(prev => [...prev, { role: 'user', text: q }]);
    setAiInput('');
    setIsAiTyping(true);
    setTimeout(() => {
      const response = generateAIResponse(q, member, state.tasks, state.clients, state.meetings);
      setAiChat(prev => [...prev, { role: 'ai', text: response }]);
      setIsAiTyping(false);
      // eslint-disable-next-line
    }, 700 + Math.random() * 400);
  };

  const formatAiText = (text: string) => {
    // Simple markdown-ish formatting
    // Task and client names are typed by people: escape them before adding our own bold and italics.
    return escapeHtml(text).split('\n').map((line, i) => {
      const bold = line.replace(/\*\*(.*?)\*\*/g, '<strong>$1</strong>');
      const italic = bold.replace(/\*(.*?)\*/g, '<em>$1</em>');
      return <p key={i} className="mb-1 last:mb-0" dangerouslySetInnerHTML={{ __html: italic }} />;
    });
  };

  return (
    <div className="flex flex-col pb-10">
      {/* Header */}
      <div className="flex items-center gap-4 mb-6 relative z-10">
        <button
          onClick={() => router.push('/team')}
          aria-label="Back to team"
          className="inline-flex h-9 w-9 items-center justify-center rounded-md bg-surface border border-border text-text-2 hover:text-text hover:bg-hover transition-colors"
        >
          <ArrowLeft className="w-5 h-5" aria-hidden="true" />
        </button>
        <h1 className="page-title text-text">Team Member Profile</h1>
      </div>

      <div className="flex flex-col bg-app-surface border border-app-border rounded-lg shadow-[var(--shadow-card)] overflow-hidden z-10 relative">
        {/* Profile Header */}
        <div className="flex flex-wrap items-start gap-6 p-6 border-b border-app-border bg-surface-2">
          <div
            className="w-20 h-20 rounded-full flex items-center justify-center text-3xl font-semibold bg-primary-soft text-primary flex-shrink-0"
            aria-hidden="true"
          >
            {member.initials}
          </div>
          <div className="flex-1 min-w-0">
            <h2 className="font-semibold text-2xl tracking-tight text-text truncate mb-1">{member.name}</h2>
            <div className="flex flex-wrap items-center gap-4 text-sm">
              <p className="font-semibold text-primary">{member.title || member.department}</p>
              <a href={`mailto:${member.email}`} className="text-text-2 hover:text-primary flex items-center gap-1.5 bg-surface border border-border px-3 py-1 rounded-md">
                <Mail className="w-4 h-4" /> {member.email}
              </a>
            </div>
            {/* Quick Stats Strip */}
            <div className="flex flex-wrap gap-4 mt-3">
              <div className="flex items-center gap-1.5 text-[13px] font-semibold text-text-2 tabular-nums">
                <BarChart3 className="w-4 h-4 text-primary" />
                <span>{efficiency === null ? 'No estimates to compare yet' : <><span className="text-text font-semibold">{efficiency}%</span> of estimated time used</>}</span>
              </div>
              <div className="flex items-center gap-1.5 text-[13px] font-semibold text-text-2 tabular-nums">
                <Clock className="w-4 h-4 text-primary" />
                <span><span className="text-text font-semibold">{totalHrs}h</span> logged</span>
              </div>
              <div className="flex items-center gap-1.5 text-[13px] font-semibold text-text-2 tabular-nums">
                <CheckCircle2 className="w-4 h-4 text-success" />
                <span><span className="text-text font-semibold">{doneTasks.length}</span> done</span>
              </div>
            </div>
          </div>
        </div>

        {/* Tabs */}
        <div role="tablist" aria-label="Member views" className="flex gap-6 px-6 border-b border-app-border bg-surface-2 pt-2 overflow-x-auto">
          {(['overview', 'gantt', 'calendar', 'list'] as const).map(view => (
            <button
              key={view}
              role="tab"
              aria-selected={memberView === view}
              onClick={() => setMemberView(view)}
              className={`pb-3 text-sm font-semibold whitespace-nowrap border-b-2 transition-colors capitalize ${memberView === view ? 'border-primary text-primary' : 'border-transparent text-text-2 hover:text-text'}`}
            >
              {view === 'overview' ? 'Overview & AI' : view}
            </button>
          ))}
        </div>

        {/* Content */}
        <div className="p-6 bg-app-bg relative">

          {/* ── OVERVIEW + AI ── */}
          {memberView === 'overview' && (
            <div className="flex flex-col gap-8 max-w-7xl mx-auto">
              {/* KPI Cards */}
              <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
                <div className="card p-4 flex flex-col gap-2">
                  <span className="text-meta font-semibold text-text-2 ">7-Day Hours</span>
                  <div className="text-2xl font-semibold tabular-nums text-text num flex items-baseline gap-1">
                    {member.hoursThisWeek}h <span className="text-[13px] text-text-2 font-semibold">/ {member.weeklyTarget}h</span>
                  </div>
                  <div className="h-1.5 w-full bg-surface-3 rounded-full overflow-hidden">
                    <div className="h-full bg-primary rounded-full" style={{ width: `${Math.min(100, (member.hoursThisWeek / member.weeklyTarget) * 100)}%` }} />
                  </div>
                </div>

                <div className="card p-4 flex flex-col gap-2">
                  <span className="text-meta font-semibold text-text-2 ">30-Day Done</span>
                  <div className="text-2xl font-semibold tabular-nums text-text num">{done30.length} <span className="text-[13px] text-text-2 font-semibold">tasks</span></div>
                  <span className="text-[11px] text-text-2">{done7.length} in last 7 days</span>
                </div>

                <div className="card p-4 flex flex-col gap-2">
                  <span className="text-meta font-semibold text-text-2 ">Efficiency</span>
                  <div className={`text-2xl font-semibold tabular-nums num ${efficiency === null ? 'text-text-2' : efficiency > 110 ? 'text-error' : efficiency > 90 ? 'text-warning' : 'text-success'}`}>
                    {efficiency === null ? '—' : `${efficiency}%`}
                  </div>
                  <span className="text-[11px] text-text-2">{totalHrs}h logged vs {Math.round(analytics.totalEstimated / 60)}h est.</span>
                </div>

                <div className="card p-4 flex flex-col gap-2">
                  <span className="text-meta font-semibold text-text-2 ">Avg Speaker Share</span>
                  <div className="text-2xl font-semibold tabular-nums text-primary num flex items-baseline gap-1">
                    {avgSpeakerShare}%
                  </div>
                  <span className="text-[11px] text-text-2">Across {memberMeetings.length} meetings</span>
                </div>
              </div>

              {/* Main Grid */}
              <div className="grid grid-cols-1 lg:grid-cols-5 gap-8">
                {/* Left: Tasks */}
                <div className="lg:col-span-3 flex flex-col gap-6">
                  {/* Active Tasks */}
                  <div className="card p-4">
                    <h3 className="text-base font-semibold text-text mb-3 flex items-center gap-2">
                      <Briefcase className="w-5 h-5 text-primary" /> Active & Upcoming ({activeTasks.length})
                    </h3>
                    <div className="flex flex-col gap-3">
                      {activeTasks.slice(0, 5).map(t => {
                        const client = state.clients.find(c => c.id === t.clientId);
                        const isOverdue = taskIsOverdue(t);
                        const pct = t.estimatedHours > 0 ? Math.min(100, Math.round((t.loggedMinutes || 0) / (t.estimatedHours * 60) * 100)) : 0;
                        return (
                          <div
                            key={t.id}
                            onClick={() => setSelectedTaskId(t.id)}
                            className="p-4 border border-border rounded-lg bg-surface-2 hover:border-[var(--c-border-strong)] cursor-pointer transition-colors group"
                          >
                            <div className="flex items-center justify-between mb-2">
                              <span className="text-[14px] font-semibold text-text group-hover:text-primary transition-colors truncate">{t.title}</span>
                              <span
                                className={`text-[11px] font-semibold px-2 py-0.5 rounded-sm flex-shrink-0 ml-2 ${t.status === 'in_progress' ? 'status-progress' : 'status-todo'}`}
                              >
                                {t.status.replace(/_/g, ' ')}
                              </span>
                            </div>
                            <div className="flex items-center gap-3 text-[11px] font-semibold text-text-2">
                              <span className="text-primary">{client?.code}</span>
                              <span className="flex items-center gap-1"><Clock className="w-3 h-3" />{t.estimatedHours}h est.</span>
                              {t.deadline && (
                                <span className={`flex items-center gap-1 ${isOverdue ? 'text-error' : ''}`}>
                                  <Calendar className="w-3 h-3" />
                                  {new Date(t.deadline).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' })}
                                </span>
                              )}
                            </div>
                            {pct > 0 && (
                              <div className="mt-2 h-1 bg-surface-3 rounded-full overflow-hidden">
                                <div
                                  className="h-full rounded-full"
                                  style={{ width: `${pct}%`, background: pct >= 100 ? 'var(--c-error)' : 'var(--c-primary)' }}
                                />
                              </div>
                            )}
                          </div>
                        );
                      })}
                      {activeTasks.length === 0 && (
                        <p className="text-[13px] text-text-2 italic p-6 text-center bg-surface-2 border border-border rounded-lg">No active tasks.</p>
                      )}
                    </div>
                  </div>

                  {/* Completed History */}
                  <div className="card p-4">
                    <h3 className="text-base font-semibold text-text mb-3 flex items-center gap-2">
                      <CheckCircle2 className="w-5 h-5 text-success" /> Task History
                    </h3>
                    <div className="flex flex-col gap-2">
                      {completedTasks.slice(0, 5).map(t => {
                        const client = state.clients.find(c => c.id === t.clientId);
                        const hrs = Math.round((t.loggedMinutes || 0) / 60);
                        return (
                          <div key={t.id} onClick={() => setSelectedTaskId(t.id)} className="p-3 border border-border rounded-lg bg-surface-2 hover:bg-hover cursor-pointer transition-colors group flex items-center gap-3">
                            <CheckCircle2 className="w-4 h-4 text-success flex-shrink-0" />
                            <div className="flex-1 min-w-0">
                              <div className="text-[13px] font-semibold text-text group-hover:text-primary truncate">{t.title}</div>
                              <div className="text-[11px] text-text-2">{client?.name} · {hrs}h logged</div>
                            </div>
                            <span className="text-[11px] text-text-2 flex-shrink-0">
                              {new Date(t.updatedAt).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' })}
                            </span>
                          </div>
                        );
                      })}
                      {completedTasks.length > 5 && (
                        <button onClick={() => setMemberView('list')} className="text-center text-[12px] text-primary font-semibold mt-1 hover:underline">
                          View all {completedTasks.length} completed tasks →
                        </button>
                      )}
                    </div>
                  </div>

                  {/* Meeting Participation */}
                  {memberMeetings.length > 0 && (
                    <div className="card p-4">
                      <h3 className="text-base font-semibold text-text mb-3 flex items-center gap-2">
                        <span aria-hidden="true" className="material-symbols-outlined text-primary">mic</span> Meeting Participation
                      </h3>
                      <div className="flex flex-col gap-4">
                        {memberMeetings.slice(0, 3).map(m => {
                          const share = m.speakerAnalytics?.find((sa: any) => sa.userId === member.id)?.percentage || 0;
                          return (
                            <div key={m.id} className="p-4 border border-border rounded-lg bg-surface-2 flex items-center gap-4">
                              <div className="w-12 h-12 rounded-full bg-primary-soft flex items-center justify-center flex-shrink-0">
                                <span className="material-symbols-outlined text-primary">groups</span>
                              </div>
                              <div className="flex-1 min-w-0">
                                <div className="text-[14px] font-semibold text-text truncate">{m.title}</div>
                                <div className="text-[11px] text-text-2">{m.time} · {m.duration} mins</div>
                              </div>
                              <div className="flex flex-col items-end gap-1 min-w-[80px]">
                                <div className="text-[13px] font-semibold text-primary">{share}% Share</div>
                                <div className="w-full h-1.5 bg-surface-3 rounded-full overflow-hidden">
                                  <div className="h-full bg-primary rounded-full" style={{ width: `${share}%` }} />
                                </div>
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  )}
                </div>

                {/* Right: AI Chatbot */}
                <div className="lg:col-span-2">
                  <div className="card p-0 flex flex-col h-full min-h-[600px] overflow-hidden">
                    {/* AI Header */}
                    <div className="flex items-center gap-3 px-5 py-4 border-b border-border bg-surface-2">
                      <div className="w-9 h-9 rounded-md bg-primary-soft flex items-center justify-center">
                        <span className="material-symbols-outlined text-primary text-[20px]">smart_toy</span>
                      </div>
                      <div>
                        <h3 className="text-sm font-semibold text-text">Nexus AI Analysis</h3>
                        <p className="text-[11px] text-text-2">Data-driven insights on {member.name.split(' ')[0]}</p>
                      </div>
                      <div className="ml-auto flex items-center gap-1.5">
                        <span className="w-2 h-2 rounded-full bg-success animate-pulse" />
                        <span className="text-[11px] text-text-2 font-semibold">LIVE DATA</span>
                      </div>
                    </div>

                    {/* Quick question chips */}
                    <div className="px-4 py-3 border-b border-border bg-surface-2 flex flex-wrap gap-1.5">
                      {QUICK_QUESTIONS.map(q => (
                        <button
                          key={q}
                          onClick={() => handleAiSubmit(q)}
                          className="text-[11px] font-semibold px-2.5 min-h-7 rounded-md border transition-colors hover:bg-primary hover:text-on-primary hover:border-primary"
                          style={{ borderColor: 'var(--c-border)', color: 'var(--c-text-2)', background: 'var(--c-surface-3)' }}
                        >
                          {q}
                        </button>
                      ))}
                    </div>

                    {/* Chat Messages */}
                    <div className="flex-1 overflow-y-auto p-4 flex flex-col gap-4 custom-scrollbar">
                      {aiChat.map((msg, i) => (
                        <div key={i} className={`flex gap-2.5 ${msg.role === 'user' ? 'flex-row-reverse' : ''}`}>
                          <div
                            className={`w-7 h-7 rounded-full flex items-center justify-center flex-shrink-0 text-[12px] ${msg.role === 'ai' ? 'bg-primary-soft' : 'bg-surface-3'}`}
                          >
                            {msg.role === 'ai'
                              ? <span className="material-symbols-outlined text-primary text-[14px]">smart_toy</span>
                              : <span className="material-symbols-outlined text-text-2 text-[14px]">person</span>
                            }
                          </div>
                          <div
                            className={`p-3 rounded-lg text-xs leading-relaxed max-w-[90%] ${
                              msg.role === 'user'
                                ? 'bg-primary-soft text-text border border-[var(--c-border)] rounded-tr-none'
                                : 'bg-surface-2 text-text border border-border rounded-tl-none'
                            }`}
                          >
                            {formatAiText(msg.text)}
                          </div>
                        </div>
                      ))}
                      {isAiTyping && (
                        <div className="flex gap-2.5">
                          <div className="w-7 h-7 rounded-full bg-primary-soft flex items-center justify-center flex-shrink-0">
                            <span className="material-symbols-outlined text-primary text-[14px]">smart_toy</span>
                          </div>
                          <div className="p-3 rounded-lg bg-surface-2 border border-border rounded-tl-none flex items-center gap-1">
                            <span className="w-1.5 h-1.5 rounded-full bg-text-3 animate-bounce" style={{ animationDelay: '0ms' }} />
                            <span className="w-1.5 h-1.5 rounded-full bg-text-3 animate-bounce" style={{ animationDelay: '150ms' }} />
                            <span className="w-1.5 h-1.5 rounded-full bg-text-3 animate-bounce" style={{ animationDelay: '300ms' }} />
                          </div>
                        </div>
                      )}
                      <div ref={chatEndRef} />
                    </div>

                    {/* Chat Input */}
                    <div className="px-4 py-3 border-t border-border bg-surface-2">
                      <form
                        onSubmit={e => { e.preventDefault(); handleAiSubmit(aiInput); }}
                        className="flex items-center gap-2"
                      >
                        <input
                          type="text"
                          aria-label="Ask about this team member"
                          className="input-base flex-1 text-[13px]"
                          placeholder="Ask about efficiency or clients…"
                          value={aiInput}
                          onChange={e => setAiInput(e.target.value)}
                          disabled={isAiTyping}
                        />
                        <button
                          type="submit"
                          disabled={!aiInput.trim() || isAiTyping}
                          aria-label="Send question"
                          className="btn-primary !px-2.5"
                        >
                          <Send className="w-4 h-4" aria-hidden="true" />
                        </button>
                      </form>
                    </div>
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* ── CALENDAR VIEW ── */}
          {memberView === 'calendar' && (
            <div className="flex flex-col h-full bg-surface-2 border border-border p-4 rounded-lg max-w-7xl mx-auto">
              <div className="flex items-center justify-between mb-6">
                <h3 className="text-base font-semibold text-text flex items-center gap-2">
                  <Calendar className="w-5 h-5 text-primary" /> Task Schedule
                </h3>
                <div className="seg">
                  <button
                    onClick={() => setCurrentMonth(new Date(currentMonth.getFullYear(), currentMonth.getMonth() - 1, 1))}
                    aria-label="Previous month"
                    className="inline-flex h-8 w-8 items-center justify-center text-text-2 hover:text-text hover:bg-hover rounded-md transition-colors"
                  >
                    <span aria-hidden="true" className="material-symbols-outlined text-[20px]">chevron_left</span>
                  </button>
                  <span className="text-sm font-semibold px-4 w-[160px] text-center">
                    {currentMonth.toLocaleDateString('en-US', { month: 'long', year: 'numeric' })}
                  </span>
                  <button
                    onClick={() => setCurrentMonth(new Date(currentMonth.getFullYear(), currentMonth.getMonth() + 1, 1))}
                    aria-label="Next month"
                    className="inline-flex h-8 w-8 items-center justify-center text-text-2 hover:text-text hover:bg-hover rounded-md transition-colors"
                  >
                    <span aria-hidden="true" className="material-symbols-outlined text-[20px]">chevron_right</span>
                  </button>
                </div>
              </div>
              <div className="flex-1 grid grid-cols-7 grid-rows-[auto_1fr_1fr_1fr_1fr_1fr] gap-2">
                {['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].map(day => (
                  <div key={day} className="text-center font-semibold text-meta text-text-2 py-2 bg-surface rounded-lg">{day}</div>
                ))}
                {Array.from({ length: 35 }).map((_, i) => {
                  const firstDay = new Date(currentMonth.getFullYear(), currentMonth.getMonth(), 1).getDay();
                  const d = new Date(currentMonth.getFullYear(), currentMonth.getMonth(), i - firstDay + 1);
                  const dateStr = calendarDay(d);
                  const dayTasks = memberTasks.filter(t => dayOf(t.deadline) === dateStr);
                  const isToday = dateStr === localDay();
                  const isCurrentMonth = d.getMonth() === currentMonth.getMonth();
                  return (
                    <div
                      key={i}
                      className={`min-h-[90px] p-2 rounded-md border transition-colors ${isToday ? 'border-primary bg-primary-soft' : 'border-border bg-surface hover:border-[var(--c-border-strong)]'} ${!isCurrentMonth ? 'opacity-30' : ''}`}
                    >
                      <div className={`text-[11px] font-semibold mb-1.5 ${isToday ? 'text-primary' : 'text-text-2'}`}>{d.getDate()}</div>
                      <div className="flex flex-col gap-1">
                        {dayTasks.map(t => (
                          <div
                            key={t.id}
                            onClick={() => setSelectedTaskId(t.id)}
                            className="text-[11px] font-semibold truncate px-1.5 py-0.5 rounded cursor-pointer border"
                            style={{ borderColor: 'var(--c-primary)', color: 'var(--c-text)', background: 'var(--c-surface-2)' }}
                            title={t.title}
                          >
                            {t.title}
                          </div>
                        ))}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {/* ── LIST VIEW ── */}
          {memberView === 'list' && (
            <div className="flex flex-col bg-surface-2 border border-border p-6 rounded-lg max-w-7xl mx-auto">
              <h3 className="text-base font-semibold text-text mb-3 flex items-center gap-2">
                <span className="material-symbols-outlined text-primary">list</span> All Tasks ({memberTasks.length})
              </h3>
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="text-meta font-semibold text-text-2 bg-surface-2" style={{ borderBottom: '1px solid var(--c-border)' }}>
                      <th className="p-3">Task</th>
                      <th className="p-3">Client</th>
                      <th className="p-3">Category</th>
                      <th className="p-3">Status</th>
                      <th className="p-3">Deadline</th>
                      <th className="p-3 text-right">Est.</th>
                      <th className="p-3 text-right">Logged</th>
                    </tr>
                  </thead>
                  <tbody>
                    {memberTasks.map(t => {
                      const client = state.clients.find(c => c.id === t.clientId);
                      const isOverdue = taskIsOverdue(t);
                      const loggedHrs = Math.round((t.loggedMinutes || 0) / 60 * 10) / 10;
                      const overrun = t.estimatedHours > 0 && (t.loggedMinutes || 0) > t.estimatedHours * 60 * 1.2;
                      return (
                        <tr
                          key={t.id}
                          className="cursor-pointer transition-colors"
                          style={{ borderBottom: '1px solid var(--c-border)' }}
                          onClick={() => setSelectedTaskId(t.id)}
                          onMouseEnter={e => (e.currentTarget.style.background = 'var(--c-hover)')}
                          onMouseLeave={e => (e.currentTarget.style.background = 'transparent')}
                        >
                          <td className="p-3 text-[13px] font-semibold text-text max-w-[220px]">
                            <div className="truncate">{t.title}</div>
                            <div className="text-[11px] text-text-2 font-normal">{t.id}</div>
                          </td>
                          <td className="p-3 text-[12px] text-text-2">{client?.code || '?'}</td>
                          <td className="p-3 text-[11px] text-text-2">{CATEGORY_LABELS[t.category] || t.category}</td>
                          <td className="p-3">
                            <span className="text-[11px] font-semibold px-2 py-0.5 rounded-sm capitalize" style={{ background: 'var(--c-surface-3)', color: 'var(--c-text-2)' }}>
                              {t.status.replace(/_/g, ' ')}
                            </span>
                          </td>
                          <td className={`p-3 text-[12px] ${isOverdue ? 'text-error font-semibold' : 'text-text-2'}`}>
                            {t.deadline ? new Date(t.deadline).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' }) : '—'}
                          </td>
                          <td className="p-3 text-[12px] text-text-2 text-right">{t.estimatedHours}h</td>
                          <td className={`p-3 text-[12px] text-right font-semibold ${overrun ? 'text-error' : 'text-text-2'}`}>
                            {loggedHrs}h {overrun && <AlertCircle className="w-3 h-3 inline" />}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
                {memberTasks.length === 0 && <p className="text-center text-text-2 text-[13px] py-8">No tasks found.</p>}
              </div>
            </div>
          )}

          {/* ── GANTT VIEW ── */}
          {memberView === 'gantt' && (
            <div className="flex flex-col bg-surface-2 border border-border p-10 rounded-lg max-w-7xl mx-auto items-center justify-center text-center">
              <span className="material-symbols-outlined text-[48px] text-primary mb-4">view_timeline</span>
              <h3 className="text-lg font-semibold text-text mb-2">View in Global Timeline</h3>
              <p className="text-sm text-text-2 max-w-[400px] mb-6">
                To view this member&apos;s full timeline, use the master Gantt chart which supports zooming and cross-member dependencies.
              </p>
              <button onClick={() => router.push('/gantt')} className="btn-primary">
                Go to Gantt Chart
              </button>
            </div>
          )}
        </div>
      </div>

      <TaskDrawer taskId={selectedTaskId} onClose={() => setSelectedTaskId(null)} />
    </div>
  );
}
