'use client';
import { localDay, dayOf, calendarDay } from '@/lib/taskDates';
import { useState } from 'react';
import { useApp } from '@/contexts/AppContext';
import TaskDrawer from '@/components/tasks/TaskDrawer';
import { PRIORITY_CONFIG } from '@/lib/data';
import { priorityTone } from '@/components/tasks/taskTokens';

export default function CalendarPage() {
  const { state } = useApp();
  const [calendarView, setCalendarView] = useState<'month' | 'year'>('month');
  const [currentMonth, setCurrentMonth] = useState(new Date());
  const [selectedTaskId, setSelectedTaskId] = useState<string | null>(null);

  const tasks = state.tasks;

  return (
    <div className="flex flex-col h-full overflow-hidden">
      <div className="flex items-center justify-between mb-5 flex-shrink-0">
        <h1 className="page-title flex items-center gap-2 text-text">
          <span aria-hidden="true" className="material-symbols-outlined text-primary" style={{ fontSize: 28 }}>calendar_month</span> Master Calendar
        </h1>
      </div>

      <div className="flex-1 flex flex-col min-h-0 overflow-y-hidden rounded-lg shadow-[var(--shadow-card)] bg-surface border border-border p-4">
        <div className="flex items-center justify-between mb-4">
          <h3 className="text-[16px] font-semibold text-text">
            {calendarView === 'month' 
              ? currentMonth.toLocaleDateString('en-US', { month: 'long', year: 'numeric' })
              : currentMonth.getFullYear()
            }
          </h3>
          <div className="flex items-center gap-4">
            <div className="seg">
              <button 
                onClick={() => setCalendarView('month')}
                aria-pressed={calendarView === 'month'}
                className={`px-3 py-1.5 rounded-sm text-[12px] font-semibold transition-colors ${calendarView === 'month' ? 'bg-surface text-text shadow-[var(--shadow-card)]' : 'text-text-2 hover:text-text'}`}
              >Month</button>
              <button 
                onClick={() => setCalendarView('year')}
                aria-pressed={calendarView === 'year'}
                className={`px-3 py-1.5 rounded-sm text-[12px] font-semibold transition-colors ${calendarView === 'year' ? 'bg-surface text-text shadow-[var(--shadow-card)]' : 'text-text-2 hover:text-text'}`}
              >Year</button>
            </div>

            <div className="seg">
              <button 
                onClick={() => setCurrentMonth(calendarView === 'month' 
                  ? new Date(currentMonth.getFullYear(), currentMonth.getMonth() - 1, 1)
                  : new Date(currentMonth.getFullYear() - 1, currentMonth.getMonth(), 1)
                )}
                aria-label={calendarView === 'month' ? 'Previous month' : 'Previous year'}
                className="px-2 py-1 hover:text-text transition-colors text-text-2 flex items-center"
              >
                <span aria-hidden="true" className="material-symbols-outlined text-[20px]">chevron_left</span>
              </button>
              <button 
                onClick={() => setCurrentMonth(new Date())}
                className="px-3 text-[12px] font-semibold text-text-2 hover:text-text transition-colors"
              >
                Today
              </button>
              <button 
                onClick={() => setCurrentMonth(calendarView === 'month'
                  ? new Date(currentMonth.getFullYear(), currentMonth.getMonth() + 1, 1)
                  : new Date(currentMonth.getFullYear() + 1, currentMonth.getMonth(), 1)
                )}
                aria-label={calendarView === 'month' ? 'Next month' : 'Next year'}
                className="px-2 py-1 hover:text-text transition-colors text-text-2 flex items-center"
              >
                <span aria-hidden="true" className="material-symbols-outlined text-[20px]">chevron_right</span>
              </button>
            </div>
          </div>
        </div>
        <div className="flex-1 overflow-y-auto custom-scrollbar pr-2">
          {calendarView === 'month' ? (
            <div className="grid grid-cols-7 gap-4">
              {['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].map(day => (
                <div key={day} className="text-center font-semibold text-[12px] text-text-3 mb-2">{day}</div>
              ))}
              {Array.from({ length: 42 }).map((_, i) => {
                const firstDayOfMonth = new Date(currentMonth.getFullYear(), currentMonth.getMonth(), 1).getDay();
                const d = new Date(currentMonth.getFullYear(), currentMonth.getMonth(), i - firstDayOfMonth + 1);
                const dateStr = calendarDay(d);
                const dayTasks = tasks.filter(t => dayOf(t.deadline) === dateStr);
                const isToday = dateStr === localDay();
                const isCurrentMonth = d.getMonth() === currentMonth.getMonth();
                
                return (
                  <div key={i} className={`min-h-[120px] p-2 rounded-lg border ${isToday ? 'border-primary bg-primary-soft' : 'border-border bg-surface-2'} ${!isCurrentMonth ? 'opacity-40' : ''}`}>
                    <div className={`text-[12px] font-semibold mb-2 tabular-nums ${isToday ? 'text-primary' : 'text-text-2'}`}>{d.getDate()}</div>
                    <div className="flex flex-col gap-1.5">
                      {dayTasks.slice(0, 3).map(t => (
                        <div 
                          key={t.id} 
                          onClick={() => setSelectedTaskId(t.id)}
                          role="button"
                          tabIndex={0}
                          onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); setSelectedTaskId(t.id); } }}
                          className="text-[11px] font-semibold truncate p-1.5 rounded-sm cursor-pointer hover:opacity-80 transition-opacity"
                          style={{ background: priorityTone(t.priority).bg, color: priorityTone(t.priority).fg }}
                          title={`${t.title} · ${PRIORITY_CONFIG[t.priority].label}`}
                        >
                          {t.title}
                        </div>
                      ))}
                      {dayTasks.length > 3 && (
                        <div className="text-[11px] font-semibold text-text-3 text-center mt-1">
                          +{dayTasks.length - 3} more
                        </div>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          ) : (
            <div className="grid grid-cols-4 gap-6 pb-4">
              {Array.from({ length: 12 }).map((_, i) => {
                const monthDate = new Date(currentMonth.getFullYear(), i, 1);
                const monthTasks = tasks.filter(t => t.deadline && new Date(t.deadline).getMonth() === i && new Date(t.deadline).getFullYear() === currentMonth.getFullYear());
                
                return (
                  <div 
                    key={i} 
                    onClick={() => {
                      setCurrentMonth(monthDate);
                      setCalendarView('month');
                    }}
                    className="p-5 rounded-lg border border-border bg-surface-2 hover:bg-[var(--c-hover)] cursor-pointer transition-colors flex flex-col h-[180px]"
                  >
                    <h4 className="text-[15px] font-semibold text-text mb-3">{monthDate.toLocaleDateString('en-US', { month: 'long' })}</h4>
                    <div className="flex-1 flex flex-col items-center justify-center">
                      {monthTasks.length > 0 ? (
                        <>
                          <span className="text-[40px] font-bold text-primary leading-none mb-1 tabular-nums">{monthTasks.length}</span>
                          <span className="text-meta font-semibold text-text-3 ">Tasks Due</span>
                        </>
                      ) : (
                        <span className="text-[13px] font-semibold text-text-3">No tasks</span>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>
      <TaskDrawer taskId={selectedTaskId} onClose={() => setSelectedTaskId(null)} />
    </div>
  );
}
