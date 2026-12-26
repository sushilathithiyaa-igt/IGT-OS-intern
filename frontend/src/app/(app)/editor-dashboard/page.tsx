'use client';
import { useState } from 'react';
import { useApp } from '@/contexts/AppContext';
import TaskDrawer from '@/components/tasks/TaskDrawer';
import TaskCard from '@/components/tasks/TaskCard';
import { PlayCircle, AlertTriangle, Video, HardDrive, UploadCloud } from 'lucide-react';

export default function EditorDashboardPage() {
  const { state } = useApp();
  const [selectedTaskId, setSelectedTaskId] = useState<string | null>(null);

  const currentUser = state.teamMembers.find(m => m.id === state.currentUserId);
  if (!currentUser) return <div className="p-10 text-center text-app-text">Please log in.</div>;

  const myTasks = state.tasks.filter(t => t.assignedTo.includes(currentUser.id) && t.category === 'video_editing');
  
  const renderTasks = myTasks.filter(t => t.status === 'in_progress');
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
              Post-Production
            </h1>
            <p className="text-sm text-app-text2 mt-0.5">
              Welcome back, {currentUser.name.split(' ')[0]}. Here is your edit bay.
            </p>
          </div>
        </header>

        <div className="flex-1 overflow-y-auto p-6 scroll-smooth custom-scrollbar">
          <div className="max-w-[1200px] mx-auto space-y-6">
            
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div className="bg-app-surface border border-app-border rounded-lg shadow-[var(--shadow-card)] p-4 flex items-center justify-between">
                <div className="flex items-center gap-4">
                  <div className="w-10 h-10 rounded-md bg-primary-soft flex items-center justify-center">
                    <UploadCloud aria-hidden="true" className="w-5 h-5 text-primary" />
                  </div>
                  <div>
                    <h3 className="font-semibold text-app-text text-sm">Upload Status</h3>
                    <p className="text-app-text2 text-xs">All active client drives synced</p>
                  </div>
                </div>
                <div className="text-right">
                  <span className="text-success text-sm font-semibold tabular-nums">100% Synced</span>
                </div>
              </div>
              
              <div className="bg-app-surface border border-app-border rounded-lg shadow-[var(--shadow-card)] p-4 flex items-center justify-between">
                <div className="flex items-center gap-4">
                  <div className="w-10 h-10 rounded-md bg-primary-soft flex items-center justify-center">
                    <HardDrive aria-hidden="true" className="w-5 h-5 text-primary" />
                  </div>
                  <div>
                    <h3 className="font-semibold text-app-text text-sm">Local NAS Storage</h3>
                    <p className="text-app-text2 text-xs">Drive E: / RAID 0</p>
                  </div>
                </div>
                <div className="text-right">
                  <div className="text-app-text font-semibold text-sm tabular-nums">4.2 TB Free</div>
                  <div className="w-24 h-1.5 bg-app-surface3 rounded-full mt-2 overflow-hidden">
                    <div className="h-full bg-primary" style={{ width: '60%' }}></div>
                  </div>
                </div>
              </div>
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-3 gap-6 pt-4">
              <section className="bg-surface-2 rounded-lg p-3 border border-app-border">
                <h2 className="text-sm font-semibold text-app-text mb-3">Upcoming Edits ({upcomingTasks.length})</h2>
                <div className="space-y-3">
                  {upcomingTasks.map(t => <TaskCard key={t.id} task={t} onClick={() => setSelectedTaskId(t.id)} />)}
                </div>
              </section>

              <section className="bg-surface-2 rounded-lg p-3 border border-app-border">
                <h2 className="text-sm font-semibold text-primary mb-3 flex items-center gap-2">
                  <Video aria-hidden="true" className="w-4 h-4" /> Editing / Rendering ({renderTasks.length})
                </h2>
                <div className="space-y-3">
                  {renderTasks.map(t => <TaskCard key={t.id} task={t} onClick={() => setSelectedTaskId(t.id)} />)}
                </div>
              </section>

              <section className="bg-surface-2 rounded-lg p-3 border border-app-border">
                <h2 className="text-sm font-semibold text-warning mb-3 flex items-center gap-2">
                  <AlertTriangle aria-hidden="true" className="w-4 h-4" /> Review Pending ({reviewTasks.length})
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
