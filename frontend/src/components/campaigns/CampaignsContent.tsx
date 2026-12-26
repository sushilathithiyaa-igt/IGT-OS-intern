'use client';

import Link from 'next/link';
import { useState } from 'react';
import CampaignsByClient from './CampaignsByClient';
import CampaignDrawer from './CampaignDrawer';

export default function CampaignsContent() {
  const [selectedCampaignId, setSelectedCampaignId] = useState<string | null>(null);

  return (
    <div className="w-full max-w-[1400px] mx-auto min-h-full flex flex-col">
      {/* Header */}
      <div className="flex items-center justify-between mb-6">
        <h1 className="page-title text-[var(--c-text)]">Campaigns</h1>
        <Link href="/marketing" className="btn-secondary">Performance figures</Link>
      </div>

      {/* Main Content Area */}
      <div className="flex-1">
        <CampaignsByClient onOpenCampaign={setSelectedCampaignId} />
      </div>

      {/* Sliding Drawer */}
      {selectedCampaignId && (
        <CampaignDrawer 
          campaignId={selectedCampaignId} 
          onClose={() => setSelectedCampaignId(null)} 
        />
      )}
    </div>
  );
}
