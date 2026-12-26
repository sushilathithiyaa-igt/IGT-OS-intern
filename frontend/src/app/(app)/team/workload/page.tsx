'use client';
import { isOpenTask, isOverdue } from '@/lib/taskDates';
import { useState } from 'react';
import { useApp } from '@/contexts/AppContext';
import { useRouter } from 'next/navigation';
import TaskDrawer from '@/components/tasks/TaskDrawer';
import { Task } from '@/lib/data';

export default function TeamWorkloadPage() {
  const { state } = useApp();
  const router = useRouter();
  const [selectedTaskId, setSelectedTaskId] = useState<string | null>(null);
  const [expandedDept, setExpandedDept] = useState<string | null>(null);
  
  // Group by department
  // Active people from the database (this page used to read a hard-coded sample roster)
  const people = state.teamMembers.filter(m => (m.accountStatus ?? 'active') === 'active');
  const departments = Array.from(new Set(people.map(m => m.department))).filter(Boolean);
  
  const deptData = departments.map(dept => {
    // Get all members in this department
    const members = people.filter(m => m.department === dept);
    const memberIds = members.map(m => m.id);
    
    // Total weekly capacity = sum of weekly targets
    const totalCapacity = members.reduce((acc, m) => acc + (m.weeklyTarget || 0), 0);
    
    // Find tasks assigned to ANY member of this department
    const tasks = state.tasks.filter(t => 
      isOpenTask(t) && 
      t.assignedTo?.some(id => memberIds.includes(id))
    );
    
    // Active tasks = in_progress
    const activeTasks = tasks.filter(t => t.status === 'in_progress');
    
    // Overdue tasks
    const overdueTasks = tasks.filter(t => isOverdue(t));
    
    // Total estimated hours for active tasks
    const totalEstimated = tasks.reduce((acc, t) => acc + (t.estimatedHours || 0), 0);
    const totalLogged = Math.round(tasks.reduce((acc, t) => acc + (t.loggedMinutes || 0), 0) / 60);

    return {
      department: dept,
      members,
      tasks,
      activeTasks,
      overdueTasks,
      totalCapacity,
      totalEstimated,
      totalLogged
    };
  });

  return (
    <div className="flex flex-col gap-8 pb-10 relative">
            <div className="flex justify-between items-end relative z-10">
        <div>
          <h1 className="page-title text-text">Department Workload</h1>
          <p className="text-sm text-text-2 mt-0.5">High-level capacity and task overview by team.</p>
        </div>
      </div>

      <div className="grid grid-cols-1 xl:grid-cols-2 gap-6 relative z-10">
        {deptData.map(dept => (
          <div key={dept.department} className="card flex flex-col h-full bg-surface">
            {/* Header */}
            <div className="p-4 border-b border-border flex items-center justify-between bg-surface-2 rounded-t-lg">
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-md bg-primary-soft flex items-center justify-center text-primary">
                  <span aria-hidden="true" className="material-symbols-outlined font-semibold">workspaces</span>
                </div>
                <div>
                  <h3 className="text-base font-semibold text-text ">
                    <button
                      type="button"
                      onClick={() => setExpandedDept(expandedDept === dept.department ? null : dept.department)}
                      aria-expanded={expandedDept === dept.department}
                      className="cursor-pointer hover:text-primary transition-colors flex items-center gap-2 "
                    >
                      {dept.department}
                      <span aria-hidden="true" className="material-symbols-outlined text-[16px]">{expandedDept === dept.department ? 'expand_less' : 'expand_more'}</span>
                    </button>
                  </h3>
                  <button 
                    onClick={() => router.push(`/team?dept=${encodeURIComponent(dept.department)}`)}
                    className="text-[11px] text-primary hover:underline text-left min-h-6"
                  >
                    View Directory &rarr;
                  </button>
                </div>
              </div>
              <div className="flex flex-col items-end">
                <span className={`text-lg font-semibold num ${dept.totalEstimated > dept.totalCapacity ? 'text-error' : 'text-primary'}`}>
                  {dept.totalEstimated}h / {dept.totalCapacity}h
                </span>
                <span className="text-meta font-semibold text-text-2 ">Allocated Capacity</span>
              </div>
            </div>
            
            {/* Body */}
            <div className="p-4 flex-1 flex flex-col gap-6">
              <div className="flex gap-4">
                <div className="flex-1 rounded-md bg-surface-2 p-3 text-center">
                  <div className="text-xl font-semibold tabular-nums text-text">{dept.activeTasks.length}</div>
                  <div className="text-meta text-text-2 font-semibold mt-1">Active Tasks</div>
                </div>
                <div className={`flex-1 rounded-md p-3 text-center ${dept.overdueTasks.length ? 'bg-error-soft text-error' : 'bg-surface-2 text-text'}`}>
                  <div className="text-xl font-semibold tabular-nums">{dept.overdueTasks.length}</div>
                  <div className="mt-1 text-meta font-semibold">Overdue</div>
                </div>
              </div>
              
              {expandedDept === dept.department && (
                <div className="flex flex-col gap-3 mt-2 mb-2 animate-in slide-in-from-top-2">
                  <h4 className="text-meta font-semibold text-text-2">Member Split</h4>
                  {dept.members.map(member => {
                    const memberTasks = dept.tasks.filter(t => t.assignedTo?.includes(member.id));
                    const est = memberTasks.reduce((acc, t) => acc + (t.estimatedHours || 0), 0);
                    const over = est > member.weeklyTarget;
                    return (
                      <div key={member.id} className="flex items-center justify-between p-3 border border-border rounded-md bg-surface-2 cursor-pointer hover:border-[var(--c-border-strong)] transition-colors" onClick={() => router.push(`/team/${member.id}`)}>
                        <div className="flex items-center gap-3">
                          <div className="w-8 h-8 rounded-full flex items-center justify-center text-[11px] font-semibold bg-primary-soft text-primary" aria-hidden="true">
                            {member.initials}
                          </div>
                          <div>
                            <div className="font-semibold text-[13px] text-text">{member.name}</div>
                            <div className="text-[11px] text-text-2 tabular-nums">{memberTasks.length} active tasks</div>
                          </div>
                        </div>
                        <div className="flex flex-col items-end">
                          <span className={`text-[13px] font-semibold num ${over ? 'text-error' : 'text-primary'}`}>
                            {est}h / {member.weeklyTarget}h
                          </span>
                          <div className="w-24 h-1.5 bg-surface-3 rounded-full mt-1 overflow-hidden">
                            <div 
                              className={`h-full rounded-full ${over ? 'bg-error' : 'bg-primary'}`} 
                              style={{ width: `${Math.min(100, (est / member.weeklyTarget) * 100)}%` }}
                            ></div>
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}

              <div>
                <h4 className="text-meta font-semibold text-text-2 mb-3">Key Active Tasks</h4>
                <div className="flex flex-col gap-2">
                  {dept.activeTasks.length === 0 ? (
                    <div className="p-4 border border-dashed border-border rounded-lg text-center text-sm text-text-2">
                      No active tasks
                    </div>
                  ) : (
                    dept.activeTasks.slice(0, 5).map(task => (
                      <div 
                        key={task.id} 
                        onClick={() => setSelectedTaskId(task.id)}
                        className="p-3 border border-border rounded-md bg-surface hover:bg-hover transition-colors cursor-pointer group flex justify-between items-center"
                      >
                        <div className="truncate pr-4">
                          <div className="font-semibold text-[13px] text-text group-hover:text-primary transition-colors truncate">{task.title}</div>
                          <div className="text-[11px] text-text-2 mt-1 tabular-nums">
                            {task.deadline ? new Date(task.deadline).toLocaleDateString('en-US', { month: 'short', day: 'numeric' }) : 'No Deadline'} 
                            {' • '} {task.estimatedHours}h est.
                          </div>
                        </div>
                        <div className="flex-shrink-0">
                          <span aria-hidden="true" className="material-symbols-outlined text-text-2 text-[16px] group-hover:text-primary">arrow_forward_ios</span>
                        </div>
                      </div>
                    ))
                  )}
                  {dept.activeTasks.length > 5 && (
                    <div className="text-center pt-2 text-[11px] font-semibold text-text-2">
                      + {dept.activeTasks.length - 5} more tasks
                    </div>
                  )}
                </div>
              </div>
            </div>
          </div>
        ))}
      </div>
      
      <TaskDrawer taskId={selectedTaskId} onClose={() => setSelectedTaskId(null)} />
    </div>
  );
}
