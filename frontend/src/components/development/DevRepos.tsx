'use client';

import Avatar from '@/components/ui/Avatar';
import React, { useState } from 'react';
import { useApp } from '@/contexts/AppContext';
import { useAuth } from '@/contexts/AuthContext';
import { GitBranch, AlertCircle, CheckCircle2, Clock, FolderGit2, X, GitCommit } from 'lucide-react';

const API_BASE = process.env.NEXT_PUBLIC_API_URL || 'http://localhost:4000';

function timeAgo(iso: string) {
  const diffMs = Date.now() - new Date(iso).getTime();
  const mins = Math.floor(diffMs / 60000);
  if (mins < 1) return 'just now';
  if (mins < 60) return `${mins}m ago`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.floor(hours / 24);
  if (days < 30) return `${days}d ago`;
  return new Date(iso).toLocaleDateString();
}

function RepoDetailPanel({ project, onClose }: { project: any; onClose: () => void }) {
  const { state } = useApp();
  const { teamMembers, githubCommits } = state;

  const repoCommits = (githubCommits || []).filter((c: any) => c.repo === project.name);
  const contributorRows = project.developers
    .map((devId: string) => {
      const member = teamMembers.find((m: any) => m.id === devId);
      if (!member) return null;
      const commits = repoCommits
        .filter((c: any) => c.userId === devId)
        .sort((a: any, b: any) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime());
      return { member, latestCommit: commits[0] || null, commitCount: commits.length };
    })
    .filter(Boolean) as { member: any; latestCommit: any; commitCount: number }[];

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4" style={{ background: 'color-mix(in srgb, var(--c-text) 45%, transparent)' }} onClick={onClose} role="dialog" aria-modal="true" aria-label={`${project.name} repository details`}>
      <div
        className="w-full max-w-2xl max-h-[85vh] overflow-y-auto rounded-xl border"
        style={{ borderColor: 'var(--c-border)', backgroundColor: 'var(--c-surface)', boxShadow: 'var(--shadow-modal)' }}
        onClick={e => e.stopPropagation()}
      >
        <div className="flex items-center justify-between p-5 border-b" style={{ borderColor: 'var(--c-border)' }}>
          <div>
            <h2 className="font-semibold text-lg" style={{ color: 'var(--c-text)' }}>{project.name}</h2>
            <p className="text-xs font-mono mt-0.5" style={{ color: 'var(--c-text-2)' }}>{project.repoName}</p>
          </div>
          <button onClick={onClose} aria-label="Close" className="inline-flex items-center justify-center w-8 h-8 rounded-md hover:bg-[var(--c-hover)]" style={{ color: 'var(--c-text-2)' }}>
            <X size={18} aria-hidden="true" />
          </button>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 p-5 border-b" style={{ borderColor: 'var(--c-border)' }}>
          <div>
            <span className="text-xs block" style={{ color: 'var(--c-text-2)' }}>Commits (Wk)</span>
            <span className="font-semibold text-lg" style={{ color: 'var(--c-text)' }}>{project.commitsThisWeek}</span>
          </div>
          <div>
            <span className="text-xs block" style={{ color: 'var(--c-text-2)' }}>Open PRs</span>
            <span className="font-semibold text-lg" style={{ color: 'var(--c-text)' }}>{project.openPRs}</span>
          </div>
          <div>
            <span className="text-xs block" style={{ color: 'var(--c-text-2)' }}>Issues</span>
            <span className="font-semibold text-lg" style={{ color: 'var(--c-text)' }}>{project.openIssues}</span>
          </div>
          <div>
            <span className="text-xs block" style={{ color: 'var(--c-text-2)' }}>Last Push</span>
            <span className="font-semibold text-lg" style={{ color: 'var(--c-text)' }}>{project.lastPush}</span>
          </div>
        </div>

        <div className="p-5">
          <h3 className="text-meta font-semibold mb-3" style={{ color: 'var(--c-text-2)' }}>Contributors</h3>
          {contributorRows.length === 0 && (
            <p className="text-sm" style={{ color: 'var(--c-text-2)' }}>No contributor data for this repo yet.</p>
          )}
          <div className="flex flex-col gap-3">
            {contributorRows.map(({ member, latestCommit, commitCount }) => (
              <div key={member.id} className="flex items-start gap-3 p-3 rounded-md" style={{ backgroundColor: 'var(--c-surface-2)' }}>
                <Avatar name={member.name} size={36} />
                <div className="flex-1 min-w-0">
                  <div className="flex items-center justify-between">
                    <span className="font-medium text-sm" style={{ color: 'var(--c-text)' }}>{member.name}</span>
                    <span className="text-xs" style={{ color: 'var(--c-text-2)' }}>{commitCount} commit{commitCount === 1 ? '' : 's'}</span>
                  </div>
                  {latestCommit ? (
                    <div className="flex items-start gap-1.5 mt-1">
                      <GitCommit size={13} className="mt-0.5 flex-shrink-0" style={{ color: 'var(--c-text-3)' }} />
                      <p className="text-xs truncate" style={{ color: 'var(--c-text-2)' }}>
                        {latestCommit.message} <span style={{ color: 'var(--c-text-3)' }}>· {timeAgo(latestCommit.timestamp)}</span>
                      </p>
                    </div>
                  ) : (
                    <p className="text-xs mt-1" style={{ color: 'var(--c-text-3)' }}>No commits recorded yet.</p>
                  )}
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}

export default function DevRepos({ search = '' }: { search?: string }) {
  const { state } = useApp();
  const { user } = useAuth();
  const { devProjects, teamMembers, currentUserId } = state;
  const [selectedProject, setSelectedProject] = useState<typeof devProjects[0] | null>(null);
  const [syncing, setSyncing] = useState(false);
  const [syncMessage, setSyncMessage] = useState('');

  const handleSync = async () => {
    setSyncing(true);
    setSyncMessage('');
    try {
      const res = await fetch(`${API_BASE}/api/github/backfill`, {
        method: 'POST',
        credentials: 'include',
      });
      const data = await res.json();
      setSyncMessage(res.ok ? data.message : (data.error || 'Failed to start sync'));
    } catch (err) {
      setSyncMessage('Could not connect to the server');
    } finally {
      setSyncing(false);
    }
  };

  const currentUser = teamMembers.find(m => m.id === currentUserId);
  const isDeveloper = currentUser?.roleTag?.includes('developer') || currentUser?.department === 'Development';

  const scopedProjects = isDeveloper
    ? devProjects.filter(p => p.developers.includes(currentUserId))
    : devProjects;

  // Searching intentionally escapes the "only repos I've worked on" scope — otherwise a
  // developer could never discover/find a repo through search unless they'd already
  // contributed to it, which defeats the point of a search box.
  const query = search.trim().toLowerCase();
  const visibleProjects = query
    ? devProjects.filter(p => p.name.toLowerCase().includes(query))
    : scopedProjects;

  const internalProjects = visibleProjects.filter(p => p.isInternal);
  const clientProjects = visibleProjects.filter(p => !p.isInternal);

  const getStatusConfig = (status: string) => {
    switch (status) {
      case 'active': return { icon: GitBranch, color: 'var(--c-success)', label: 'Active' };
      case 'at_risk': return { icon: AlertCircle, color: 'var(--c-error)', label: 'At Risk' };
      case 'handover': return { icon: Clock, color: 'var(--c-warning)', label: 'Handover' };
      case 'completed': return { icon: CheckCircle2, color: 'var(--c-primary)', label: 'Completed' };
      default: return { icon: GitBranch, color: 'var(--c-text-2)', label: status };
    }
  };

  const renderProjectCard = (project: typeof devProjects[0]) => {
    const statusCfg = getStatusConfig(project.status);
    const StatusIcon = statusCfg.icon;

    return (
      <div
        key={project.id}
        onClick={() => setSelectedProject(project)}
        onKeyDown={e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); setSelectedProject(project); } }}
        role="button"
        tabIndex={0}
        aria-label={`Open ${project.name} details`}
        className="rounded-lg border p-5 flex flex-col gap-4 transition-colors hover:border-[var(--c-border-strong)] cursor-pointer"
        style={{ borderColor: 'var(--c-border)', backgroundColor: 'var(--c-surface)' }}
      >
        <div className="flex justify-between items-start gap-4">
          <div>
            <h3 className="font-semibold text-lg" style={{ color: 'var(--c-text)' }}>{project.name}</h3>
            <p className="text-sm font-mono mt-1" style={{ color: 'var(--c-text-2)' }}>{project.repoName}</p>
          </div>
          <div 
            className="flex items-center gap-1.5 px-2.5 py-1 rounded-sm text-xs font-medium border"
            style={{ 
              borderColor: `color-mix(in srgb, ${statusCfg.color} 35%, transparent)`, 
              backgroundColor: `color-mix(in srgb, ${statusCfg.color} 12%, transparent)`, 
              color: statusCfg.color 
            }}
          >
            <StatusIcon size={14} aria-hidden="true" />
            {statusCfg.label}
          </div>
        </div>

        {project.alertMessage && (
          <div className="text-xs p-2.5 rounded-md font-medium text-error bg-error-soft border border-error/30">
            {project.alertMessage}
          </div>
        )}

        {project.progressPercent !== undefined && (
          <div className="space-y-1.5 mt-auto pt-2">
            <div className="flex justify-between text-xs font-medium" style={{ color: 'var(--c-text-2)' }}>
              <span>Progress</span>
              <span className="tabular-nums">{project.progressPercent}%</span>
            </div>
            <div className="h-1.5 w-full rounded-full overflow-hidden" style={{ backgroundColor: 'var(--c-surface-2)' }}>
              <div 
                className="h-full rounded-full transition-all duration-200" 
                style={{ width: `${project.progressPercent}%`, backgroundColor: 'var(--c-primary)' }}
              />
            </div>
          </div>
        )}

        <div className="grid grid-cols-3 gap-2 mt-2 pt-4 border-t tabular-nums" style={{ borderColor: 'var(--c-border)' }}>
          <div className="flex flex-col">
            <span className="text-xs" style={{ color: 'var(--c-text-2)' }}>Commits (Wk)</span>
            <span className="font-semibold" style={{ color: 'var(--c-text)' }}>{project.commitsThisWeek}</span>
          </div>
          <div className="flex flex-col">
            <span className="text-xs" style={{ color: 'var(--c-text-2)' }}>Open PRs</span>
            <span className="font-semibold" style={{ color: 'var(--c-text)' }}>{project.openPRs}</span>
          </div>
          <div className="flex flex-col">
            <span className="text-xs" style={{ color: 'var(--c-text-2)' }}>Issues</span>
            <span className="font-semibold" style={{ color: 'var(--c-text)' }}>{project.openIssues}</span>
          </div>
        </div>

        <div className="flex items-center justify-between mt-2">
          <div className="flex -space-x-2">
            {project.developers.map((devId: string) => {
              const member = teamMembers.find(m => m.id === devId);
              if (!member) return null;
              return (
                <span key={member.id} title={member.name}><Avatar name={member.name} size={32} /></span>
              );
            })}
          </div>
          <div className="text-xs" style={{ color: 'var(--c-text-2)' }}>
            Last push: {project.lastPush}
          </div>
        </div>
      </div>
    );
  };

  const syncBar = user?.role === 'admin' && (
    <div className="flex items-center gap-3 mb-2">
      <button
        onClick={handleSync}
        disabled={syncing}
        className="btn-secondary"
      >
        {syncing ? 'Starting sync…' : 'Sync GitHub History'}
      </button>
      {syncMessage && <span className="text-xs" style={{ color: 'var(--c-text-2)' }}>{syncMessage}</span>}
    </div>
  );

  if (visibleProjects.length === 0) {
    return (
      <div className="flex flex-col gap-4 pb-10">
        {syncBar}
        <div className="flex flex-col items-center justify-center h-64" style={{ color: 'var(--c-text-2)' }}>
          <FolderGit2 size={48} aria-hidden="true" className="mb-4 text-[var(--c-text-3)]" />
          <p>{query ? 'No projects match your search.' : 'No projects assigned to you.'}</p>
        </div>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-8 pb-10">
      {syncBar}

      {clientProjects.length > 0 && (
        <section>
          <h2 className="text-lg font-semibold mb-4" style={{ color: 'var(--c-text)' }}>Client Projects</h2>
          <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-6">
            {clientProjects.map(renderProjectCard)}
          </div>
        </section>
      )}

      {internalProjects.length > 0 && (
        <section>
          <h2 className="text-lg font-semibold mb-4" style={{ color: 'var(--c-text)' }}>Internal Infrastructure</h2>
          <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-6">
            {internalProjects.map(renderProjectCard)}
          </div>
        </section>
      )}

      {selectedProject && <RepoDetailPanel project={selectedProject} onClose={() => setSelectedProject(null)} />}
    </div>
  );
}
