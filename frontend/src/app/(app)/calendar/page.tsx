'use client';

import React, { useState, useEffect, useMemo, useRef } from 'react';
import { htmlToText } from '@/lib/safeText';
import { useApp } from '@/contexts/AppContext';
import { useAuth } from '@/contexts/AuthContext';
import { useRouter } from 'next/navigation';
import { fetchGoogleCalendarEvents, GoogleEvent } from '@/lib/googleCalendar';
import { ChevronLeft, ChevronRight, Calendar as CalendarIcon, Video, AlignLeft, Sparkles, X, Link as LinkIcon } from 'lucide-react';
import { Task } from '@/lib/data';
import GanttView from '@/components/tasks/GanttView';
import TaskDrawer from '@/components/tasks/TaskDrawer';
import { priorityTone } from '@/components/tasks/taskTokens';

type ViewMode = 'day' | 'week' | 'month' | 'year';

export default function CalendarPage() {
  const { state, dispatch } = useApp();
  const { user } = useAuth();
  const router = useRouter();
  const [view, setView] = useState<ViewMode>('week');
  const [currentDate, setCurrentDate] = useState(new Date());
  
  const [selectedEvent, setSelectedEvent] = useState<GoogleEvent | null>(null);
  const [isPrepPanelOpen, setIsPrepPanelOpen] = useState(false);

  const [ganttModalDate, setGanttModalDate] = useState<Date | null>(null);
  const [ganttSelectedTaskId, setGanttSelectedTaskId] = useState<string | null>(null);

  const [loading, setLoading] = useState(true);
  const [googleEmail, setGoogleEmail] = useState<string | null>(null);

  // Surfaced next to the Connect/Sync button so a mismatched Google account (wrong one
  // picked at the OAuth consent screen) is immediately visible here, instead of silently
  // showing someone else's calendar under this login.
  useEffect(() => {
    async function loadGoogleStatus() {
      if (!user) return;
      try {
        const baseUrl = process.env.NEXT_PUBLIC_API_URL || 'http://localhost:4000';
        const res = await fetch(`${baseUrl}/api/google/status`, {
          credentials: 'include',
          cache: 'no-store',
        });
        if (res.ok) {
          const data = await res.json();
          setGoogleEmail(data.email || null);
        }
      } catch (err) {
        console.error('Failed to load Google connection status:', err);
      }
    }
    loadGoogleStatus();
  }, [user]);

  // Auto scroll to current time in day/week views
  const timeGridRef = useRef<HTMLDivElement>(null);
  
  useEffect(() => {
    if ((view === 'day' || view === 'week') && timeGridRef.current) {
      const now = new Date();
      const scrollPosition = (now.getHours() - 1) * 60; // 1 hour before now
      timeGridRef.current.scrollTop = scrollPosition;
    }
  }, [view]);

  // Fetch google events
  useEffect(() => {
    async function loadEvents() {
      setLoading(true);
      const minDate = new Date(currentDate);
      minDate.setDate(1);
      minDate.setMonth(minDate.getMonth() - 1); // Fetch +/- 1 month
      const maxDate = new Date(currentDate);
      maxDate.setDate(28);
      maxDate.setMonth(maxDate.getMonth() + 2);
      
      const { events, connected } = await fetchGoogleCalendarEvents(
        !!user,
        minDate.toISOString(),
        maxDate.toISOString()
      );
      dispatch({ type: 'SET_GOOGLE_EVENTS', payload: { events, connected } });
      setLoading(false);
    }
    loadEvents();
  }, [currentDate, user, dispatch]);

  const tasksWithDeadlines = useMemo(() => {
    return state.tasks.filter(t => t.deadline && t.status !== 'done' && t.status !== 'cancelled');
  }, [state.tasks]);

  const handlePrev = () => {
    const next = new Date(currentDate);
    if (view === 'day') next.setDate(next.getDate() - 1);
    else if (view === 'week') next.setDate(next.getDate() - 7);
    else next.setMonth(next.getMonth() - 1);
    setCurrentDate(next);
  };

  const handleNext = () => {
    const next = new Date(currentDate);
    if (view === 'day') next.setDate(next.getDate() + 1);
    else if (view === 'week') next.setDate(next.getDate() + 7);
    else next.setMonth(next.getMonth() + 1);
    setCurrentDate(next);
  };

  const handleToday = () => {
    setCurrentDate(new Date());
  };

  const openEventPrep = (e: React.MouseEvent, evt: GoogleEvent) => {
    e.stopPropagation();
    setSelectedEvent(evt);
    setIsPrepPanelOpen(true);
  };

  // Close the day-gantt modal on Escape
  useEffect(() => {
    if (!ganttModalDate) return;
    const handler = (e: KeyboardEvent) => { if (e.key === 'Escape') setGanttModalDate(null); };
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, [ganttModalDate]);

  // Helpers for grid
  const getDaysInView = () => {
    if (view === 'day') return [currentDate];
    if (view === 'week') {
      const start = new Date(currentDate);
      const day = start.getDay();
      const diff = start.getDate() - day + (day === 0 ? -6 : 1); // Adjust when day is sunday
      start.setDate(diff);
      const days = [];
      for (let i = 0; i < 7; i++) {
        const d = new Date(start);
        d.setDate(d.getDate() + i);
        days.push(d);
      }
      return days;
    }
    // Month view days
    const start = new Date(currentDate.getFullYear(), currentDate.getMonth(), 1);
    const day = start.getDay();
    const diff = start.getDate() - day + (day === 0 ? -6 : 1);
    start.setDate(diff);
    const days = [];
    for (let i = 0; i < 42; i++) {
      const d = new Date(start);
      d.setDate(d.getDate() + i);
      days.push(d);
    }
    return days;
  };

  const daysInView = getDaysInView();
  const isToday = (d: Date) => {
    const today = new Date();
    return d.getDate() === today.getDate() && d.getMonth() === today.getMonth() && d.getFullYear() === today.getFullYear();
  };

  return (
    <div className="relative flex h-full flex-col overflow-hidden">
      {/* Header */}
      <div className="flex flex-shrink-0 flex-wrap items-center justify-between gap-3 pb-4">
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
          <h1 className="page-title text-app-text">Calendar</h1>
          <div className="seg">
            <button onClick={handlePrev} aria-label="Previous period" className="p-1.5 hover:bg-app-surface rounded-sm text-app-text2 hover:text-app-text"><ChevronLeft aria-hidden="true" className="w-5 h-5" /></button>
            <button onClick={handleToday} className="px-3 py-1 text-sm font-medium hover:bg-app-surface rounded-sm text-app-text2 hover:text-app-text">Today</button>
            <button onClick={handleNext} aria-label="Next period" className="p-1.5 hover:bg-app-surface rounded-sm text-app-text2 hover:text-app-text"><ChevronRight aria-hidden="true" className="w-5 h-5" /></button>
          </div>
          <span className="text-lg font-medium text-app-text ml-2">
            {currentDate.toLocaleDateString('default', { month: 'long', year: 'numeric' })}
          </span>
        </div>
        
        <div className="flex flex-wrap items-center gap-3">
          <div role="group" aria-label="Calendar view" className="seg">
            {(['day', 'week', 'month', 'year'] as ViewMode[]).map(m => (
              <button
                key={m}
                onClick={() => setView(m)}
                aria-pressed={view === m}
                className={`px-4 py-1.5 rounded-sm text-sm font-medium capitalize transition-colors ${
                  view === m ? 'bg-app-surface2 text-app-text shadow-[var(--shadow-card)]' : 'text-app-text2 hover:text-app-text'
                }`}
              >
                {m}
              </button>
            ))}
          </div>
          <div className="flex flex-col items-end gap-1">
            <button
              className="btn-primary"
              onClick={() => {
                if (state.isGoogleConnected) {
                  setCurrentDate(new Date(currentDate)); // re-trigger loadEvents
                  return;
                }
                if (!user?.id) return;
                const baseUrl = process.env.NEXT_PUBLIC_API_URL || 'http://localhost:4000';
                window.location.href = `${baseUrl}/api/google/connect`;
              }}
              disabled={loading}
            >
              <Sparkles aria-hidden="true" className="w-4 h-4" />
              {state.isGoogleConnected ? 'Sync Now' : 'Connect Google'}
            </button>
            {state.isGoogleConnected && (
              googleEmail ? (
                <span className="text-[11px] text-app-text2">Synced with {googleEmail}</span>
              ) : (
                <button
                  className="text-[11px] text-primary hover:underline"
                  onClick={() => {
                    if (!user?.id) return;
                    const baseUrl = process.env.NEXT_PUBLIC_API_URL || 'http://localhost:4000';
                    window.location.href = `${baseUrl}/api/google/connect`;
                  }}
                >
                  Reconnect to verify which account this is →
                </button>
              )
            )}
          </div>
        </div>
      </div>

      {/* Main Content Area */}
      <div className="flex-1 overflow-hidden flex relative">
        
        {/* Calendar Grid */}
        <div className="flex-1 flex flex-col h-full overflow-hidden">
          
          {/* Day / Week Header */}
          {(view === 'day' || view === 'week') && (
            <div className="flex border-b border-app-border flex-shrink-0" style={{ paddingLeft: '60px' }}>
              {daysInView.map((d, i) => (
                <div key={i} className="flex-1 py-3 text-center border-l border-app-border border-opacity-30">
                  <p className="text-xs font-semibold text-app-text2 mb-1">{d.toLocaleDateString('default', { weekday: 'short' })}</p>
                  <p className={`text-xl font-semibold tabular-nums ${isToday(d) ? 'text-primary bg-primary-soft w-8 h-8 rounded-full flex items-center justify-center mx-auto' : 'text-app-text'}`}>
                    {d.getDate()}
                  </p>
                </div>
              ))}
            </div>
          )}

          {/* Month Header */}
          {view === 'month' && (
            <div className="flex border-b border-app-border flex-shrink-0 bg-app-surface2">
              {['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].map(day => (
                <div key={day} className="flex-1 py-2 text-center text-xs font-semibold text-app-text2 ">{day}</div>
              ))}
            </div>
          )}

          {/* Time Grid (Day/Week) */}
          {(view === 'day' || view === 'week') && (
            <div className="flex-1 overflow-y-auto relative bg-app-bg" ref={timeGridRef}>
              
              {/* NOW Line Indicator — bright on today's column, thin/dim on past days, hidden on future days */}
              <div className="absolute top-0 left-[60px] right-0 bottom-0 z-20 pointer-events-none flex">
                {daysInView.map((d, i) => {
                  const dCopy = new Date(d); dCopy.setHours(0, 0, 0, 0);
                  const todayCopy = new Date(); todayCopy.setHours(0, 0, 0, 0);
                  if (dCopy.getTime() > todayCopy.getTime()) return <div key={i} className="flex-1" />;
                  const today = isToday(d);
                  return (
                    <div key={i} className="flex-1 relative">
                      <div
                        className="absolute left-0 right-0 flex items-center"
                        style={{ top: `${new Date().getHours() * 60 + new Date().getMinutes()}px` }}
                      >
                        {today && <div className="w-2 h-2 rounded-full bg-error -ml-1 flex-shrink-0"></div>}
                        <div
                          className={
                            today
                              ? 'h-[2px] bg-error opacity-80 w-full'
                              : 'h-px bg-error opacity-25 w-full'
                          }
                        ></div>
                      </div>
                    </div>
                  );
                })}
              </div>

              {/* Grid Lines */}
              <div className="relative h-[1440px]">
                {Array.from({ length: 24 }).map((_, i) => (
                  <div key={i} className="absolute w-full flex" style={{ top: `${i * 60}px` }}>
                    <div className="w-[60px] flex-shrink-0 text-right pr-3 -mt-2">
                      <span className="text-[11px] font-medium text-app-text3 tabular-nums">{i === 0 ? '12 AM' : i < 12 ? `${i} AM` : i === 12 ? '12 PM' : `${i - 12} PM`}</span>
                    </div>
                    <div className="flex-1 border-t border-app-border border-opacity-30"></div>
                  </div>
                ))}
                
                {/* Events & Task Deadlines Overlay */}
                <div className="absolute top-0 left-[60px] right-0 bottom-0 flex">
                  {daysInView.map((d, i) => {
                    const dayEvents = state.googleEvents.filter(e => {
                      const estart = new Date(e.start.dateTime);
                      return estart.getDate() === d.getDate() && estart.getMonth() === d.getMonth();
                    });

                    const dayTasks = tasksWithDeadlines.filter(t => {
                      const tdeadline = new Date(t.deadline!);
                      return tdeadline.getDate() === d.getDate() && tdeadline.getMonth() === d.getMonth();
                    });

                    return (
                      <div key={i} className="flex-1 border-l border-app-border border-opacity-30 relative px-1">
                        
                        {/* Render Google Events */}
                        {dayEvents.map(evt => {
                          const start = new Date(evt.start.dateTime);
                          const end = new Date(evt.end.dateTime);
                          const top = start.getHours() * 60 + start.getMinutes();
                          const height = Math.max(20, (end.getTime() - start.getTime()) / 60000);
                          
                          return (
                            <div 
                              key={evt.id}
                              onClick={(e) => openEventPrep(e, evt)}
                              role="button"
                              tabIndex={0}
                              onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); openEventPrep(e as unknown as React.MouseEvent, evt); } }}
                              className="absolute left-1 right-1 rounded-md p-2 cursor-pointer border overflow-hidden group hover:z-30 transition-colors bg-info-soft border-info/40"
                              style={{ 
                                top: `${top}px`, 
                                height: `${height}px`,
                                zIndex: 10
                              }}
                            >
                              <div className="absolute left-0 top-0 bottom-0 w-1 bg-info"></div>
                              <div className="flex items-center gap-1">
                                <p className="text-xs font-semibold text-info truncate flex-1">{evt.summary}</p>
                                {state.meetingNotes && state.meetingNotes.some((n: any) => n.googleEventId === evt.id) && (
                                  <button
                                    onClick={(e) => { e.stopPropagation(); router.push(`/ai?tab=meeting&prefill=${evt.id}`); }}
                                    className="flex-shrink-0 px-1 py-0.5 rounded-sm bg-primary-soft text-primary"
                                    title="View AI meeting notes"
                                    aria-label="View AI meeting notes"
                                  >
                                    <span aria-hidden="true" className="material-symbols-outlined text-[14px] block">smart_toy</span>
                                  </button>
                                )}
                              </div>
                              <p className="text-[11px] text-app-text2 truncate tabular-nums">
                                {start.toLocaleTimeString([], {hour: '2-digit', minute:'2-digit'})} - {end.toLocaleTimeString([], {hour: '2-digit', minute:'2-digit'})}
                              </p>
                            </div>
                          );
                        })}

                        {/* Render Task Deadlines as compact clickable chips, priority-colored */}
                        {dayTasks.map(task => {
                          const deadline = new Date(task.deadline!);
                          const top = deadline.getHours() * 60 + deadline.getMinutes();
                          const priorityColor = priorityTone(task.priority).fg;
                          return (
                            <div
                              key={`task-${task.id}`}
                              onClick={() => setGanttSelectedTaskId(task.id)}
                              role="button"
                              tabIndex={0}
                              onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); setGanttSelectedTaskId(task.id); } }}
                              className="absolute left-1 right-1 rounded-md px-2 py-1 cursor-pointer border overflow-hidden group hover:z-30 transition-colors flex items-center gap-1"
                              style={{
                                top: `${top}px`,
                                height: '22px',
                                background: `color-mix(in srgb, ${priorityColor} 16%, var(--c-surface))`,
                                borderColor: priorityColor,
                                zIndex: 15,
                              }}
                              title={`Deadline: ${task.title} — ${deadline.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`}
                            >
                              <div className="absolute left-0 top-0 bottom-0 w-1" style={{ background: priorityColor }}></div>
                              <span aria-hidden="true" className="material-symbols-outlined text-[12px]" style={{ color: priorityColor }}>flag</span>
                              <p className="text-[11px] font-semibold truncate" style={{ color: priorityColor }}>{task.title}</p>
                            </div>
                          );
                        })}
                      </div>
                    );
                  })}
                </div>
              </div>
            </div>
          )}

          {/* Month Grid */}
          {view === 'month' && (
            <div className="flex-1 grid grid-cols-7 grid-rows-6 border-l border-t border-app-border overflow-y-auto">
              {daysInView.map((d, i) => {
                const dayEvents = state.googleEvents.filter((e: any) => {
                  const estart = new Date(e.start.dateTime);
                  return estart.getDate() === d.getDate() && estart.getMonth() === d.getMonth() && estart.getFullYear() === d.getFullYear();
                });
                const dayTasks = tasksWithDeadlines.filter(t => {
                  const tdeadline = new Date(t.deadline!);
                  return tdeadline.getDate() === d.getDate() && tdeadline.getMonth() === d.getMonth() && tdeadline.getFullYear() === d.getFullYear();
                });
                
                const isCurrentMonth = d.getMonth() === currentDate.getMonth();

                return (
                  <div
                    key={i}
                    onClick={() => setGanttModalDate(d)}
                    className={`border-r border-b border-app-border p-2 min-h-[120px] overflow-hidden hover:overflow-y-auto custom-scrollbar flex flex-col cursor-pointer ${isCurrentMonth ? 'bg-app-bg hover:bg-app-surface2' : 'bg-app-surface2 opacity-50'}`}
                  >
                    <div className="flex justify-between items-start mb-2 shrink-0">
                      <span className={`text-sm font-semibold tabular-nums w-7 h-7 flex items-center justify-center rounded-full ${isToday(d) ? 'bg-primary text-on-primary' : 'text-app-text2'}`}>
                        {d.getDate()}
                      </span>
                    </div>
                    
                    <div className="space-y-1 flex-1">
                      {dayEvents.map(evt => (
                        <div key={evt.id} onClick={(e) => openEventPrep(e, evt)} role="button" tabIndex={0} onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); e.stopPropagation(); openEventPrep(e as unknown as React.MouseEvent, evt); } }} className="px-1.5 py-0.5 rounded-sm text-[11px] font-semibold truncate cursor-pointer hover:opacity-80 bg-info-soft text-info">
                          {evt.summary}
                        </div>
                      ))}
                      {dayTasks.map(task => (
                        <div key={task.id} className="px-1.5 py-0.5 rounded-sm text-[11px] font-semibold truncate hover:opacity-80 flex items-center gap-1" style={{ background: priorityTone(task.priority).bg, color: priorityTone(task.priority).fg }} title={`Deadline: ${task.title}`}>
                          <span aria-hidden="true" className="w-1.5 h-1.5 rounded-full shrink-0" style={{ background: priorityTone(task.priority).fg }}></span> {task.title}
                        </div>
                      ))}
                    </div>
                  </div>
                );
              })}
            </div>
          )}

          {/* Year Grid */}
          {view === 'year' && (
            <div className="flex-1 overflow-y-auto p-6 bg-app-bg custom-scrollbar">
              <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-6 max-w-7xl mx-auto">
                {Array.from({ length: 12 }).map((_, monthIndex) => {
                  const date = new Date(currentDate.getFullYear(), monthIndex, 1);
                  const monthName = date.toLocaleDateString('default', { month: 'long' });
                  
                  // Calculate days for this month's mini grid
                  const start = new Date(date);
                  const day = start.getDay();
                  const diff = start.getDate() - day + (day === 0 ? -6 : 1);
                  start.setDate(diff);
                  const days = [];
                  for (let i = 0; i < 42; i++) {
                    const d = new Date(start);
                    d.setDate(d.getDate() + i);
                    days.push(d);
                  }

                  return (
                    <div key={monthIndex} className="bg-app-surface border border-app-border rounded-lg p-4 shadow-[var(--shadow-card)] hover:border-primary/50 transition-colors">
                      <h3 className="text-lg font-semibold text-app-text mb-3">{monthName}</h3>
                      <div className="grid grid-cols-7 gap-1 mb-1">
                        {['M', 'T', 'W', 'T', 'F', 'S', 'S'].map((d, i) => (
                          <div key={i} className="text-center text-[11px] font-semibold text-app-text3">{d}</div>
                        ))}
                      </div>
                      <div className="grid grid-cols-7 gap-1">
                        {days.map((d, i) => {
                          const isCurrentMonth = d.getMonth() === monthIndex;
                          const isTdy = isToday(d);
                          
                          // Check if day has events or tasks
                          const hasEvent = state.googleEvents.some((e: any) => {
                            const estart = new Date(e.start.dateTime);
                            return estart.getDate() === d.getDate() && estart.getMonth() === d.getMonth() && estart.getFullYear() === d.getFullYear();
                          });
                          const hasTask = tasksWithDeadlines.some(t => {
                            const tdeadline = new Date(t.deadline!);
                            return tdeadline.getDate() === d.getDate() && tdeadline.getMonth() === d.getMonth() && tdeadline.getFullYear() === d.getFullYear();
                          });

                          return (
                            <div 
                              key={i} 
                              onClick={() => {
                                setCurrentDate(d);
                                setView('day');
                              }}
                              role="button"
                              tabIndex={0}
                              onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); setCurrentDate(d); setView('day'); } }}
                              aria-label={`${d.toLocaleDateString('default', { weekday: 'long', month: 'long', day: 'numeric' })}${hasEvent ? ', has events' : ''}${hasTask ? ', has task deadlines' : ''}`}
                              className={`aspect-square flex flex-col items-center justify-center rounded-sm text-[11px] cursor-pointer hover:bg-app-surface2 transition-colors relative tabular-nums
                                ${!isCurrentMonth ? 'text-app-text3 opacity-40' : isTdy ? 'bg-primary text-on-primary font-semibold' : 'text-app-text2 font-medium'}
                              `}
                            >
                              <span>{d.getDate()}</span>
                              <div className="flex gap-0.5 mt-0.5">
                                {hasEvent && <span className={`w-1 h-1 rounded-full ${isTdy ? 'bg-on-primary' : 'bg-info'}`}></span>}
                                {hasTask && <span className={`w-1 h-1 rounded-full ${isTdy ? 'bg-on-primary' : 'bg-warning'}`}></span>}
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </div>

        {/* Sliding Right Panel - Prep & AI Notes */}
        <div 
          className={`flex-shrink-0 w-[380px] bg-app-surface border-l border-app-border flex flex-col transition-transform duration-200 transform ${isPrepPanelOpen && selectedEvent ? 'translate-x-0' : 'translate-x-full absolute right-0 top-0 bottom-0 z-50'}`}
          style={{ boxShadow: isPrepPanelOpen ? 'var(--shadow-drawer)' : 'none' }}
          aria-label="Event details"
        >
          {selectedEvent && (
            <>
              {/* Prep Header */}
              <div className="p-5 border-b border-app-border flex justify-between items-start">
                <div>
                  <h3 className="font-semibold text-lg text-app-text mb-1">{selectedEvent.summary}</h3>
                  <p className="text-xs text-app-text2 font-medium tabular-nums">
                    {new Date(selectedEvent.start.dateTime).toLocaleString()} - {new Date(selectedEvent.end.dateTime).toLocaleTimeString()}
                  </p>
                </div>
                <button onClick={() => setIsPrepPanelOpen(false)} aria-label="Close event details" className="text-app-text2 hover:text-app-text p-1 bg-app-surface2 rounded-md">
                  <X aria-hidden="true" className="w-5 h-5" />
                </button>
              </div>

              {/* Prep Actions */}
              <div className="p-5 border-b border-app-border space-y-3">
                {selectedEvent.meetLink && (
                  <a href={selectedEvent.meetLink} target="_blank" rel="noreferrer" className="btn-primary w-full">
                    <Video aria-hidden="true" className="w-4 h-4" /> Join Google Meet
                  </a>
                )}
                <button className="btn-secondary w-full">
                  <LinkIcon aria-hidden="true" className="w-4 h-4" /> Copy Link
                </button>
              </div>

              {/* AI Context / Notes */}
              <div className="flex-1 overflow-y-auto p-5">
                <div className="flex items-center gap-2 mb-4">
                  <Sparkles aria-hidden="true" className="w-4 h-4 text-primary" />
                  <h4 className="text-sm font-semibold text-app-text2">AI Meeting Prep</h4>
                </div>
                
                <div className="bg-primary-soft border border-primary/30 rounded-lg p-4 mb-6">
                  <p className="text-sm text-app-text mb-3 leading-relaxed">
                    Based on recent emails and tasks, the client will likely ask about the <strong className="text-primary">Q3 Campaign Creatives</strong>.
                  </p>
                  <ul className="text-[13px] text-app-text2 space-y-2 list-disc pl-4">
                    <li>Task "Draft Ad Copy" is <strong className="text-success">Done</strong></li>
                    <li>Task "Render final video" is <strong className="text-info">In Progress</strong> (due in 2 hours)</li>
                  </ul>
                  <button className="btn-secondary mt-4 !min-h-0 !py-1.5 !px-3 !text-xs">
                    Generate Full Brief
                  </button>
                </div>

                <div className="flex items-center gap-2 mb-4">
                  <AlignLeft aria-hidden="true" className="w-4 h-4 text-app-text3" />
                  <h4 className="text-sm font-semibold text-app-text2">Attendees</h4>
                </div>
                
                <div className="space-y-2">
                  {selectedEvent.attendees ? selectedEvent.attendees.map((a, i) => (
                    <div key={i} className="flex items-center gap-3 p-2 rounded-md hover:bg-app-surface2 transition-colors">
                      <div className="w-8 h-8 rounded-full bg-app-surface3 flex items-center justify-center text-xs font-semibold text-app-text">
                        {a.email.charAt(0).toUpperCase()}
                      </div>
                      <div className="min-w-0">
                        <p className="text-sm font-medium text-app-text truncate">{a.email}</p>
                        <p className="text-[11px] text-app-text2 capitalize">{a.responseStatus || 'needsAction'}</p>
                      </div>
                    </div>
                  )) : (
                    <p className="text-xs text-app-text2">No attendees listed.</p>
                  )}
                </div>

                {selectedEvent.description && (
                  <div className="mt-8">
                    <h4 className="text-sm font-semibold text-app-text2 mb-3">Description</h4>
                    <div className="whitespace-pre-line text-sm text-app-text2 [overflow-wrap:anywhere]">{htmlToText(selectedEvent.description)}</div>
                  </div>
                )}
              </div>
            </>
          )}
        </div>
      </div>

      {/* Day-click Gantt popup */}
      {ganttModalDate && (
        <div
          role="presentation"
          className="fixed inset-0 z-50 flex items-center justify-center p-4 scrim animate-in fade-in duration-200"
          onClick={() => setGanttModalDate(null)}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="cal-day-title"
            className="bg-surface-2 border border-border rounded-xl shadow-[var(--shadow-modal)] w-full max-w-6xl h-[85vh] overflow-hidden flex flex-col"
            onClick={e => e.stopPropagation()}
          >
            <div className="flex items-center justify-between p-4 border-b border-border bg-surface flex-shrink-0">
              <h3 id="cal-day-title" className="font-semibold text-[16px] text-text flex items-center gap-2">
                <CalendarIcon aria-hidden="true" className="w-5 h-5 text-primary" />
                {ganttModalDate.toLocaleDateString('default', { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' })}
              </h3>
              <button
                onClick={() => setGanttModalDate(null)}
                aria-label="Close"
                className="text-text-2 hover:text-text transition-colors p-1 rounded-sm"
              >
                <X aria-hidden="true" className="w-5 h-5" />
              </button>
            </div>
            <div className="flex-1 min-h-0 p-4 overflow-hidden">
              <GanttView
                selectedTaskId={ganttSelectedTaskId}
                setSelectedTaskId={setGanttSelectedTaskId}
                clientFilter=""
                memberFilter=""
                priorityFilter=""
                initialDate={ganttModalDate}
              />
            </div>
          </div>
        </div>
      )}

      <TaskDrawer taskId={ganttSelectedTaskId} onClose={() => setGanttSelectedTaskId(null)} />
    </div>
  );
}
