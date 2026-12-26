'use client';

import React, { useState } from 'react';
import DevActivityFeed from './DevActivityFeed';
import DevRepos from './DevRepos';
import DevMetrics from './DevMetrics';
import DevArchitecture from './DevArchitecture';
import DevDeliveryCentre from './DevDeliveryCentre';
import Tabs from '@/components/ui/Tabs';
import { SearchField } from '@/components/ui/Field';

const TABS = [
  { key: 'delivery', label: 'Delivery centre' },
  { key: 'repos', label: 'Repos & projects' },
  { key: 'activity', label: 'Activity feed' },
  { key: 'metrics', label: 'Metrics' },
  { key: 'architecture', label: 'Architecture' },
];

export default function DevContent() {
  const [tab, setTab] = useState('delivery');
  const [search, setSearch] = useState('');

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <Tabs label="Development sections" value={tab} onChange={setTab} tabs={TABS} />
        {tab === 'repos' && <div className="w-full sm:w-64"><SearchField label="Search" value={search} onChange={setSearch} placeholder="Repos or projects" /></div>}
      </div>
      <div role="tabpanel" id={`panel-${tab}`} aria-labelledby={`tab-${tab}`}>
        {tab === 'delivery' && <DevDeliveryCentre />}
        {tab === 'repos' && <DevRepos search={search} />}
        {tab === 'activity' && <DevActivityFeed />}
        {tab === 'metrics' && <DevMetrics />}
        {tab === 'architecture' && <DevArchitecture />}
      </div>
    </div>
  );
}
