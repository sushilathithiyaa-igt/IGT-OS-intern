'use client';

import React from 'react';
import { useApp } from '@/contexts/AppContext';
import { GitCommit, Plus, Minus, Building2 } from 'lucide-react';

// GitHub authors known to be the shared org account (attributed to whoever/whatever merges
// a PR via GitHub's web UI) rather than any single employee — shown with a distinct label
// instead of a blank "??", since these will never match a real teamMembers entry.
const ORG_ACCOUNT_NAMES = new Set(['contact-igt', 'invictus global tech pvt ltd', 'invictus global tech']);

function getRelativeTime(dateString: string) {
  const date = new Date(dateString);
  const now = new Date();
  const diffInSeconds = Math.floor((now.getTime() - date.getTime()) / 1000);

  if (diffInSeconds < 60) return `${diffInSeconds}s ago`;
  const diffInMinutes = Math.floor(diffInSeconds / 60);
  if (diffInMinutes < 60) return `${diffInMinutes}m ago`;
  const diffInHours = Math.floor(diffInMinutes / 60);
  if (diffInHours < 24) return `${diffInHours}h ago`;
  const diffInDays = Math.floor(diffInHours / 24);
  if (diffInDays < 30) return `${diffInDays}d ago`;
  return date.toLocaleDateString();
}

export default function DevActivityFeed() {
  const { state } = useApp();
  const { githubCommits, teamMembers, currentUserId } = state;

  const currentUser = teamMembers.find(m => m.id === currentUserId);
  const isDeveloper = currentUser?.roleTag?.includes('developer') || currentUser?.department === 'Development';

  // Filter commits
  const visibleCommits = isDeveloper 
    ? githubCommits.filter(c => c.userId === currentUserId)
    : githubCommits;

  // Sort by newest
  const sortedCommits = [...visibleCommits].sort((a, b) => 
    new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime()
  );

  return (
    <div className="flex flex-col gap-4">
      <div className="rounded-lg border overflow-hidden overflow-x-auto" style={{ borderColor: 'var(--c-border)', backgroundColor: 'var(--c-surface)' }}>
        <table className="w-full text-left text-sm">
          <thead style={{ backgroundColor: 'var(--c-surface-2)', color: 'var(--c-text-2)' }}>
            <tr>
              <th scope="col" className="py-3 px-4 text-meta font-semibold">Developer</th>
              <th scope="col" className="py-3 px-4 text-meta font-semibold">Repository</th>
              <th scope="col" className="py-3 px-4 text-meta font-semibold">Commit Message</th>
              <th scope="col" className="py-3 px-4 text-meta font-semibold text-right">Changes</th>
              <th scope="col" className="py-3 px-4 text-meta font-semibold text-right">Time</th>
            </tr>
          </thead>
          <tbody className="divide-y border-app-border">
            {sortedCommits.map(commit => {
              const author = teamMembers.find(m => m.id === commit.userId);
              const isOrgAccount = !author && !!commit.authorName && ORG_ACCOUNT_NAMES.has(commit.authorName.trim().toLowerCase());
              return (
                <tr key={commit.id} className="hover:bg-[var(--c-hover)] transition-colors">
                  <td className="py-3 px-4">
                    <div className="flex items-center gap-3">
                      <div
                        className={`w-7 h-7 rounded-full flex items-center justify-center text-xs font-bold shrink-0 ${author?.color ? 'text-white' : ''}`}
                        style={author?.color ? { backgroundColor: author.color } : { backgroundColor: 'var(--c-surface-3)', color: 'var(--c-text-2)' }}
                      >
                        {isOrgAccount ? <Building2 size={14} aria-label="Organisation account" /> : (author?.initials || '??')}
                      </div>
                      <span className="font-medium" style={{ color: 'var(--c-text)' }}>
                        {author?.name || commit.authorName || 'Unknown'}
                      </span>
                    </div>
                  </td>
                  <td className="py-3 px-4">
                    <span className="px-2.5 py-1 rounded-sm font-mono text-xs" style={{ backgroundColor: 'var(--c-surface-2)', color: 'var(--c-text)' }}>
                      {commit.repo}
                    </span>
                  </td>
                  <td className="py-3 px-4" style={{ color: 'var(--c-text)' }}>
                    <div className="flex items-center gap-2">
                      <GitCommit size={14} aria-hidden="true" className="text-primary shrink-0" />
                      <span className="font-medium">{commit.message}</span>
                    </div>
                  </td>
                  <td className="py-3 px-4 text-right">
                    <div className="flex items-center justify-end gap-3 text-xs font-mono">
                      <span className="flex items-center text-success tabular-nums">
                        <Plus size={12} aria-hidden="true" />{commit.additions}
                      </span>
                      <span className="flex items-center text-error tabular-nums">
                        <Minus size={12} aria-hidden="true" />{commit.deletions}
                      </span>
                    </div>
                  </td>
                  <td className="py-3 px-4 text-right" style={{ color: 'var(--c-text-2)' }}>
                    {getRelativeTime(commit.timestamp)}
                  </td>
                </tr>
              );
            })}
            
            {sortedCommits.length === 0 && (
              <tr>
                <td colSpan={5} className="py-8 text-center" style={{ color: 'var(--c-text-2)' }}>
                  No commits to show. Commits appear here once GitHub is connected.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}
