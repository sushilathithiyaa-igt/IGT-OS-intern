'use client';
import { useState, useEffect } from 'react';
import { useRouter } from 'next/navigation';
import { useApp } from '@/contexts/AppContext';
import { Copy, ExternalLink, Search, ShieldCheck } from 'lucide-react';
import { ClientCredential } from '@/lib/data';
import ApiKeysTab from '@/components/credentials/ApiKeysTab';

export default function CredentialsPage() {
  const router = useRouter();
  const { state } = useApp();
  const [search, setSearch] = useState('');
  const [activeTab, setActiveTab] = useState<'clients' | 'api-keys'>('clients');

  const currentUser = state.teamMembers.find(m => m.id === state.currentUserId);
  const canShare = currentUser?.role === 'super_admin' || currentUser?.role === 'admin';

  useEffect(() => {
    if (currentUser && (currentUser.role === 'team' || currentUser.role === 'ops')) {
      router.push('/my-workspace');
    }
  }, [currentUser, router]);

  const filteredCredentials = (state.credentials || []).filter(cred => {
    const client = state.clients.find(c => c.id === cred.clientId);
    const searchString = `${client?.name} ${cred.platform} ${cred.username}`.toLowerCase();
    return searchString.includes(search.toLowerCase());
  });

  const copyToClipboard = (text: string) => {
    navigator.clipboard.writeText(text);
  };

  const platformIcons: Record<string, string> = {
    instagram: 'photo_camera',
    youtube: 'play_circle',
    facebook: 'thumb_up',
    website: 'language',
    hosting: 'dns'
  };

  return (
    <div className="flex flex-col h-full overflow-hidden relative">
      <div className="flex flex-wrap gap-3 items-center justify-between mb-5 flex-shrink-0">
        <h1 className="page-title text-text flex items-center gap-2">
          <span className="material-symbols-outlined text-primary" aria-hidden="true" style={{ fontSize: 28 }}>key</span> Secure Credentials
        </h1>
        <div className="flex gap-3">
          {activeTab === 'clients' && <span className="text-label text-text-2">Adding and sharing client logins is not available yet.</span>}
        </div>
      </div>

      {canShare && (
        <div className="seg mb-5">
          {(['clients', 'api-keys'] as const).map(tab => (
            <button
              key={tab}
              onClick={() => setActiveTab(tab)}
              aria-pressed={activeTab === tab}
              className={`px-4 py-2 rounded-md text-[13px] font-semibold transition-colors ${
                activeTab === tab ? 'bg-surface text-text shadow-[var(--shadow-card)]' : 'text-text-2 hover:text-text'
              }`}
            >
              {tab === 'clients' ? 'Client Credentials' : 'API Keys'}
            </button>
          ))}
        </div>
      )}

      {activeTab === 'api-keys' ? (
        <div className="flex-1 min-h-0 overflow-y-auto custom-scrollbar">
          <ApiKeysTab />
        </div>
      ) : (
      <>
      <div className="mb-4 flex gap-4 flex-shrink-0">
        <div className="relative flex-1 max-w-md">
          <Search aria-hidden="true" className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-text-3" />
          <input
            type="text"
            placeholder="Search by client, platform, or username..."
            aria-label="Search credentials"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="input-base !pl-9"
          />
        </div>
      </div>

      <div className="mb-6 rounded-lg border border-warning/30 bg-warning-soft p-4 flex items-start gap-3" role="note">
        <span className="material-symbols-outlined text-warning mt-0.5" aria-hidden="true">lock</span>
        <div>
          <h4 className="text-[13px] font-bold text-warning mb-1">Secure Password Storage Coming Soon</h4>
          <p className="text-[13px] text-text-2">For security reasons, plaintext passwords have been removed from the dashboard. A secure encrypted vault is currently in development and will be available soon.</p>
        </div>
      </div>


      <div className="flex-1 min-h-0 overflow-y-auto custom-scrollbar">
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4 pb-8">
          {filteredCredentials.map(cred => {
            const client = state.clients.find(c => c.id === cred.clientId);
            
            return (
              <div 
                key={cred.id} 
                className={`card-surface2 p-5 border transition-colors duration-150 relative border-border hover:border-border-strong`}
              >
                
                <div className="flex items-start justify-between mb-4 pl-6">
                  <div className="flex items-center gap-3">
                    <div className="w-10 h-10 rounded-md bg-surface flex items-center justify-center text-primary border border-border">
                      <span className="material-symbols-outlined" aria-hidden="true">{platformIcons[cred.platform] || 'key'}</span>
                    </div>
                    <div>
                      <h3 className="font-bold text-[14px] text-text">{client?.name || 'Unknown Client'}</h3>
                      <p className="text-[12px] text-text-2 capitalize">{cred.platform}</p>
                    </div>
                  </div>
                  <div className="flex gap-2">
                    {cred.url && (
                      <a href={cred.url} target="_blank" rel="noreferrer" aria-label={`Open ${cred.platform} for ${client?.name || 'client'}`} className="inline-flex items-center justify-center w-8 h-8 rounded-md text-text-2 hover:text-primary hover:bg-[var(--c-hover)] transition-colors">
                        <ExternalLink aria-hidden="true" className="w-4 h-4" />
                      </a>
                    )}
                  </div>
                </div>

                <div className="space-y-3 pl-6">
                  <div className="flex flex-col gap-1">
                    <span className="text-meta font-semibold text-text-2 ">Username</span>
                    <div className="flex items-center justify-between bg-surface p-2 rounded-md border border-border">
                      <span className="text-[13px] font-mono text-text">{cred.username}</span>
                      <button onClick={() => copyToClipboard(cred.username)} aria-label={`Copy username for ${client?.name || 'client'} ${cred.platform}`} className="inline-flex items-center justify-center w-8 h-8 rounded-md text-text-2 hover:text-primary hover:bg-[var(--c-hover)] transition-colors">
                        <Copy aria-hidden="true" className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                </div>

              </div>
            );
          })}
        </div>
      </div>
      </>
      )}

      {/* Share Modal */}
    </div>
  );
}
