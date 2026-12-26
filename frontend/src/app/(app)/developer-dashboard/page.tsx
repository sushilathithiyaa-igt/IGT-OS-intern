'use client';
import { useState } from 'react';
import { useApp } from '@/contexts/AppContext';
import TaskDrawer from '@/components/tasks/TaskDrawer';
import TaskCard from '@/components/tasks/TaskCard';
import { Terminal, CheckCircle2, CloudLightning, GitCommit, PlayCircle } from 'lucide-react';

export default function DeveloperDashboardPage() {
  const { state } = useApp();
  const [selectedTaskId, setSelectedTaskId] = useState<string | null>(null);

  const currentUser = state.teamMembers.find(m => m.id === state.currentUserId);
  if (!currentUser) return <div className="p-10 text-center text-app-text">Please log in.</div>;

  const myTasks = state.tasks.filter(t => t.assignedTo.includes(currentUser.id));
  
  const devTasks = myTasks.filter(t => t.status === 'in_progress');
  const reviewTasks = myTasks.filter(t => t.status === 'in_review');
  const upcomingTasks = myTasks.filter(t => t.status === 'todo');

  return (
    <>
      <div className="flex-1 flex flex-col h-full bg-app-bg overflow-hidden relative">
        <header className="glass flex-shrink-0 sticky top-0 z-20 px-6 py-3 flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="page-title text-app-text flex items-center gap-3">
              <div className="w-8 h-8 rounded-md flex items-center justify-center font-semibold text-xs bg-primary-soft text-primary" aria-hidden="true">
                {currentUser.initials}
              </div>
              Dev Console
            </h1>
            <p className="text-sm text-app-text2 mt-0.5">
              Welcome back, {currentUser.name.split(' ')[0]}. Here is your sprint overview.
            </p>
          </div>
        </header>

        <div className="flex-1 overflow-y-auto p-6 scroll-smooth custom-scrollbar">
          <div className="max-w-[1200px] mx-auto space-y-6">
            
            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
              <div className="bg-app-surface border border-app-border rounded-lg shadow-[var(--shadow-card)] p-4">
                <div className="flex items-center gap-3 mb-2">
                  <CloudLightning aria-hidden="true" className="w-5 h-5 text-success" />
                  <h3 className="font-semibold text-app-text text-sm">Production</h3>
                </div>
                <div className="flex items-center justify-between">
                  <span className="text-xs text-app-text2">api.igtos.com</span>
                  <span className="text-xs bg-success-soft text-success px-2 py-0.5 rounded-sm font-semibold">Healthy</span>
                </div>
              </div>
              
              <div className="bg-app-surface border border-app-border rounded-lg shadow-[var(--shadow-card)] p-4">
                <div className="flex items-center gap-3 mb-2">
                  <CloudLightning aria-hidden="true" className="w-5 h-5 text-warning" />
                  <h3 className="font-semibold text-app-text text-sm">Staging</h3>
                </div>
                <div className="flex items-center justify-between">
                  <span className="text-xs text-app-text2">staging.igtos.com</span>
                  <span className="text-xs bg-warning-soft text-warning px-2 py-0.5 rounded-sm font-semibold">Building...</span>
                </div>
              </div>
              
              <div className="bg-app-surface border border-app-border rounded-lg shadow-[var(--shadow-card)] p-4">
                <div className="flex items-center gap-3 mb-2">
                  <GitCommit aria-hidden="true" className="w-5 h-5 text-primary" />
                  <h3 className="font-semibold text-app-text text-sm">Recent Commits</h3>
                </div>
                <div className="flex items-center justify-between">
                  <span className="text-xs text-app-text2">main branch</span>
                  <span className="text-xs text-app-text font-mono">b3d9f1a</span>
                </div>
              </div>
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-3 gap-6 pt-4">
              <section className="bg-surface-2 rounded-lg p-3 border border-app-border">
                <h2 className="text-sm font-semibold text-app-text mb-3">Sprint Backlog ({upcomingTasks.length})</h2>
                <div className="space-y-3">
                  {upcomingTasks.map(t => <TaskCard key={t.id} task={t} onClick={() => setSelectedTaskId(t.id)} />)}
                </div>
              </section>

              <section className="bg-surface-2 rounded-lg p-3 border border-app-border">
                <h2 className="text-sm font-semibold text-primary mb-3 flex items-center gap-2">
                  <Terminal aria-hidden="true" className="w-4 h-4" /> Coding ({devTasks.length})
                </h2>
                <div className="space-y-3">
                  {devTasks.map(t => <TaskCard key={t.id} task={t} onClick={() => setSelectedTaskId(t.id)} />)}
                </div>
              </section>

              <section className="bg-surface-2 rounded-lg p-3 border border-app-border">
                <h2 className="text-sm font-semibold text-warning mb-3 flex items-center gap-2">
                  <CheckCircle2 aria-hidden="true" className="w-4 h-4" /> Code Review / PR ({reviewTasks.length})
                </h2>
                <div className="space-y-3">
                  {reviewTasks.map(t => <TaskCard key={t.id} task={t} onClick={() => setSelectedTaskId(t.id)} />)}
                </div>
              </section>
            </div>

          </div>
        </div>
      </div>
      <TaskDrawer taskId={selectedTaskId} onClose={() => setSelectedTaskId(null)} />
    </>
  );
}
