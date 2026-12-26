'use client';

import React, { useState, useMemo } from 'react';
import { useApp } from '@/contexts/AppContext';
import { getTaskTypeStats, getAgencyWeekHeatmap, isoToYYYYMMDD, toISTDate } from '@/lib/analytics';
import { DEFAULT_BENCHMARKS, TASK_TYPE_LABELS, TaskCategory } from '@/lib/data';
import ProvenanceBadge from '@/components/ui/ProvenanceBadge';
import { BarChart3, Clock, Zap, Target, TrendingUp, Users, Filter } from 'lucide-react';

// Pulse OS chart series palette (chart series are the only place raw hex is allowed)
const PULSE_SERIES = ['#8DBF2F', '#3FA7A0', '#E0A030', '#6B8FD6', '#D8644B', '#9A8CC9', '#4F9E6E', '#A3A19A'];

export default function AnalyticsPage() {
  const { state } = useApp();
  const [dateRange, setDateRange] = useState<30 | 7 | 90>(30);
  const [selectedCategory, setSelectedCategory] = useState<TaskCategory | 'all'>('all');

  // 1. Studio Throughput (Task Types)
  const taskTypeStats = useMemo(() => {
    const types = new Set(state.tasks.map(t => t.taskType).filter(Boolean) as string[]);
    const stats = Array.from(types).map(type => 
      getTaskTypeStats(type, dateRange, state.timeEntries, state.tasks, DEFAULT_BENCHMARKS)
    ).filter(s => s.count > 0);
    
    // Sort by count descending
    return stats.sort((a, b) => b.count - a.count);
  }, [state.tasks, state.timeEntries, dateRange]);

  // Filter stats by category if needed
  const filteredStats = useMemo(() => {
    if (selectedCategory === 'all') return taskTypeStats;
    // Map taskType back to category if we strictly need to, 
    // but in reality we might just filter tasks directly. 
    // For simplicity, we just show all types currently active.
    return taskTypeStats; 
  }, [taskTypeStats, selectedCategory]);

  // 2. Agency Heatmap
  const heatmapData = useMemo(() => {
    // eslint-disable-next-line
    const weekStartIso = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000).toISOString(); // Past 7 days
    return getAgencyWeekHeatmap(weekStartIso, state.timeEntries, state.teamMembers);
  }, [state.timeEntries, state.teamMembers]);

  // Aggregate Metrics
  const totalCompleted = taskTypeStats.reduce((sum, s) => sum + s.count, 0);
  const totalMinutes = taskTypeStats.reduce((sum, s) => sum + s.avgMinutes * s.count, 0);
  const totalBenchmark = taskTypeStats.reduce((sum, s) => sum + s.benchmarkMinutes * s.count, 0);
  
  const overallEfficiency = totalBenchmark > 0 ? (totalBenchmark / totalMinutes) * 100 : 100;

  return (
    <div className="flex flex-col">
      <div className="mb-6 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="page-title text-app-text mb-1">Studio Analytics</h1>
          <p className="text-sm text-app-text2">
            Production throughput, utilization, and efficiency metrics
          </p>
        </div>
        <div role="group" aria-label="Date range" className="seg">
          {[7, 30, 90].map(days => (
            <button
              key={days}
              onClick={() => setDateRange(days as 7 | 30 | 90)}
              aria-pressed={dateRange === days}
              className={`px-4 py-1.5 rounded-sm text-sm font-medium transition-colors ${
                dateRange === days 
                  ? 'bg-primary text-on-primary' 
                  : 'text-app-text2 hover:bg-hover hover:text-app-text'
              }`}
            >
              {days}d
            </button>
          ))}
        </div>
      </div>

      {/* KPI strip */}
      <section aria-label="Studio KPIs" className="rounded-lg border border-app-border bg-surface overflow-hidden mb-8">
        <div className="grid grid-cols-2 md:grid-cols-4 gap-px bg-[var(--c-border)]">
          <div className="bg-surface px-4 py-3">
            <div className="flex items-center gap-2 mb-1 text-app-text2">
              <Target aria-hidden="true" className="w-4 h-4" />
              <h3 className="text-xs">Total Output</h3>
            </div>
            <p className="text-xl font-semibold tabular-nums text-app-text">{totalCompleted} <span className="text-xs font-normal text-app-text2">units</span></p>
          </div>

          <div className="bg-surface px-4 py-3">
            <div className="flex items-center gap-2 mb-1 text-app-text2">
              <Clock aria-hidden="true" className="w-4 h-4" />
              <h3 className="text-xs">Time Logged</h3>
            </div>
            <p className="text-xl font-semibold tabular-nums text-app-text">{Math.round(totalMinutes / 60)} <span className="text-xs font-normal text-app-text2">hrs</span></p>
          </div>

          <div className="bg-surface px-4 py-3">
            <div className="flex items-center gap-2 mb-1 text-app-text2">
              <TrendingUp aria-hidden="true" className="w-4 h-4" />
              <h3 className="text-xs">Benchmark Var</h3>
            </div>
            <div className="flex items-baseline gap-2">
              <p className="text-xl font-semibold tabular-nums text-app-text">{Math.abs(Math.round(100 - overallEfficiency))}%</p>
              <span className={`text-xs font-medium ${overallEfficiency > 100 ? 'text-error' : 'text-success'}`}>
                <span aria-hidden="true">{overallEfficiency > 100 ? '▲' : '▼'} </span>{overallEfficiency > 100 ? 'Over' : 'Under'} Target
              </span>
            </div>
          </div>

          <div className="bg-surface px-4 py-3">
            <div className="flex items-center gap-2 mb-1 text-app-text2">
              <Zap aria-hidden="true" className="w-4 h-4" />
              <h3 className="text-xs">Avg Efficiency</h3>
            </div>
            <p className="text-xl font-semibold tabular-nums text-app-text">{Math.round(overallEfficiency)}%</p>
          </div>
        </div>
        <div className="px-4 py-2 border-t border-app-border bg-surface-2 flex items-center gap-2 text-[11px] text-app-text2">
          <ProvenanceBadge kind="DERIVED" note="Computed from task time entries and the default task benchmarks in the selected date range" />
          <span>Computed from logged time entries vs default benchmarks.</span>
        </div>
      </section>

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        
        {/* Production Throughput */}
        <div className="lg:col-span-2 bg-app-surface border border-app-border rounded-lg p-6">
          <div className="flex items-center gap-2 mb-6">
            <BarChart3 aria-hidden="true" className="w-4 h-4 text-app-text2" />
            <h2 className="text-sm font-semibold text-app-text">Production Throughput</h2>
          </div>
          
          <div className="space-y-6">
            {filteredStats.map(stat => (
              <div key={stat.taskType} className="flex flex-col gap-2">
                <div className="flex justify-between items-center text-sm">
                  <span className="font-medium text-app-text">{TASK_TYPE_LABELS[stat.taskType] || stat.taskType}</span>
                  <div className="flex gap-4 text-app-text2 text-xs tabular-nums">
                    <span className={stat.efficiency > 110 ? 'text-error font-medium' : stat.efficiency < 90 ? 'text-success font-medium' : ''}>
                      <span aria-hidden="true">{stat.efficiency > 110 ? '▲' : stat.efficiency < 90 ? '▼' : '●'} </span>
                      {stat.efficiency > 110 ? 'Over target' : stat.efficiency < 90 ? 'Under target' : 'On target'}
                    </span>
                    <span>{stat.count} items</span>
                    <span>Avg: {Math.round(stat.avgMinutes)}m</span>
                    <span>Target: {stat.benchmarkMinutes}m</span>
                  </div>
                </div>
                
                {/* Progress bar comparing avg vs benchmark */}
                <div className="w-full h-3 bg-surface-3 rounded-sm overflow-hidden flex relative">
                  <div 
                    className={`h-full ${stat.efficiency > 110 ? 'bg-error' : stat.efficiency < 90 ? 'bg-success' : 'bg-primary'}`}
                    style={{ width: `${Math.min((stat.avgMinutes / Math.max(stat.benchmarkMinutes, 1)) * 100, 100)}%` }}
                  />
                  {/* Benchmark indicator line */}
                  <div 
                    className="absolute top-0 bottom-0 w-0.5 bg-text z-10"
                    style={{ left: `${Math.min((stat.benchmarkMinutes / Math.max(stat.avgMinutes, stat.benchmarkMinutes, 1)) * 100, 100)}%` }}
                  />
                </div>
              </div>
            ))}

            {filteredStats.length === 0 && (
              <div className="py-12 text-center text-app-text2 text-sm">
                No production data for this period.
              </div>
            )}
          </div>
        </div>

        {/* Team Heatmap */}
        <div className="bg-app-surface border border-app-border rounded-lg p-6">
          <div className="flex items-center gap-2 mb-6">
            <Users aria-hidden="true" className="w-4 h-4 text-app-text2" />
            <h2 className="text-sm font-semibold text-app-text">Team Utilization (7d)</h2>
          </div>

          <div className="space-y-4">
            {heatmapData.filter(d => d.days.some(day => day.minutes > 0)).map(person => (
              <div key={person.member.id} className="flex items-center gap-3">
                <div className="w-8 h-8 rounded-full flex items-center justify-center text-xs font-semibold bg-primary-soft text-primary flex-shrink-0" title={person.member.name}>
                  {person.member.initials}
                </div>
                <div className="flex-1 flex gap-1">
                  {person.days.map((day, i) => {
                    // Calculate intensity (max 8 hours = 480 mins)
                    const intensity = Math.min(day.minutes / 480, 1);
                    return (
                      <div 
                        key={i} 
                        title={`${day.date}: ${Math.round(day.minutes/60)}h ${day.minutes%60}m`}
                        role="img"
                        aria-label={`${person.member.name} ${day.date}: ${Math.round(day.minutes/60)}h ${day.minutes%60}m`}
                        className="flex-1 h-8 rounded-sm transition-colors bg-surface-3"
                        style={day.minutes > 0
                          ? { backgroundColor: `color-mix(in srgb, var(--c-primary) ${Math.round((0.2 + intensity * 0.8) * 100)}%, var(--c-surface))` }
                          : undefined}
                      />
                    );
                  })}
                </div>
              </div>
            ))}
            
            {heatmapData.filter(d => d.days.some(day => day.minutes > 0)).length === 0 && (
              <div className="py-8 text-center text-app-text2 text-sm">
                No time logged in the past 7 days.
              </div>
            )}
          </div>
          
          <div className="mt-6 flex justify-between items-center text-meta text-app-text2 ">
            <span>Less</span>
            <div aria-hidden="true" className="flex gap-1 w-24">
              <div className="flex-1 h-2 rounded-sm bg-surface-3"></div>
              <div className="flex-1 h-2 rounded-sm" style={{ backgroundColor: 'color-mix(in srgb, var(--c-primary) 40%, var(--c-surface))' }}></div>
              <div className="flex-1 h-2 rounded-sm" style={{ backgroundColor: 'color-mix(in srgb, var(--c-primary) 70%, var(--c-surface))' }}></div>
              <div className="flex-1 h-2 rounded-sm bg-primary"></div>
            </div>
            <span>More</span>
          </div>
        </div>


      </div>
    </div>
  );
}
