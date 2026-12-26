'use client';

import React, { useMemo, useState } from 'react';
import Link from 'next/link';
import { useApp } from '@/contexts/AppContext';
import { lasts, money, standing } from '@/lib/adFunds';
import { useMarketingData, useIntegrations, DbCampaign } from '@/lib/useMarketingData';
import ProvenanceBadge, { Provenance } from '@/components/ui/ProvenanceBadge';
import PageHeader from '@/components/ui/PageHeader';
import KpiCard from '@/components/ui/KpiCard';
import Panel from '@/components/ui/Panel';
import StatusChip, { ChipTone } from '@/components/ui/StatusChip';
import Tabs from '@/components/ui/Tabs';
import { FilterBar, SelectField } from '@/components/ui/Field';

const BUDGET_WARN_PCT = 90;

const inr = (n: number) => `₹${Math.round(n).toLocaleString('en-IN')}`;
const int = (n: number) => Math.round(n).toLocaleString('en-IN');
const num = (v: unknown) => (v == null || v === '' ? null : Number(v));
const PLATFORM_LABEL: Record<string, string> = { google: 'Google', meta: 'Meta', youtube: 'YouTube', whatsapp: 'WhatsApp', email: 'Email', offline: 'Offline' };
const STATUS_TONE: Record<string, ChipTone> = { running: 'success', planned: 'neutral', paused: 'warning', completed: 'info' };

export default function MarketingDashboard() {
  const { state } = useApp();
  const { campaigns, balances, loading, error, canSeeBalances } = useMarketingData();
  const registry = useIntegrations();
  const [tab, setTab] = useState('overview');
  const [clientF, setClientF] = useState('all');
  const [statusF, setStatusF] = useState('all');

  const clientName = (id: string) => state.clients.find(c => c.id === id)?.name || 'Unknown client';
  const types = useMemo(() => [...new Set(campaigns.map(c => c.campaign_type))], [campaigns]);
  const rows = useMemo(() => campaigns.filter((c: DbCampaign) =>
    (tab === 'overview' || c.campaign_type === tab) && (clientF === 'all' || c.client_id === clientF) && (statusF === 'all' || c.status === statusF)), [campaigns, tab, clientF, statusF]);
  const bal = useMemo(() => balances.filter(b => (tab === 'overview' || b.platform === `${tab}_ads`) && (clientF === 'all' || b.clientId === clientF)), [balances, tab, clientF]);

  const withSpend = rows.filter(c => num(c.spend_inr) != null);
  const spend = withSpend.reduce((a, c) => a + (num(c.spend_inr) || 0), 0);
  const leadsAll = rows.reduce((a, c) => a + (num(c.leads) || 0), 0);
  const both = rows.filter(c => num(c.spend_inr) != null && (num(c.leads) || 0) > 0);
  const cpl = both.length ? both.reduce((a, c) => a + (num(c.spend_inr) || 0), 0) / both.reduce((a, c) => a + (num(c.leads) || 0), 0) : null;
  // Budget used only over campaigns with both budget and spend recorded (otherwise the ratio would be mismatched)
  const budgeted = rows.filter(c => num(c.budget_inr) != null && (num(c.budget_inr) || 0) > 0 && num(c.spend_inr) != null);
  const budgetUsed = budgeted.length ? (budgeted.reduce((a, c) => a + (num(c.spend_inr) || 0), 0) / budgeted.reduce((a, c) => a + (num(c.budget_inr) || 0), 0)) * 100 : null;
  const conversions = rows.reduce((a, c) => a + (num(c.conversions) || 0), 0);

  const funnel = [
    ['Impressions', rows.reduce((a, c) => a + (num(c.impressions) || 0), 0)],
    ['Clicks', rows.reduce((a, c) => a + (num(c.clicks) || 0), 0)],
    ['Leads', leadsAll],
    ['Conversions', conversions],
  ] as const;

  // Issue queue: every item is a statement about recorded data, with the campaign it concerns.
  const issues = useMemo(() => {
    const list: { key: string; tone: ChipTone; label: string; text: string }[] = [];
    rows.forEach(c => {
      const sp = num(c.spend_inr), ld = num(c.leads), bu = num(c.budget_inr);
      if (c.status === 'running' && (sp == null || sp === 0)) list.push({ key: `${c.id}-nospend`, tone: 'warning', label: 'Missing source', text: `${c.campaign_name} is running but has no spend recorded` });
      if (sp && sp > 0 && !ld) list.push({ key: `${c.id}-nolead`, tone: 'danger', label: 'No leads', text: `${c.campaign_name}: ${inr(sp)} spent with no leads recorded` });
      if (bu && sp != null && (sp / bu) * 100 >= BUDGET_WARN_PCT && c.status !== 'completed') list.push({ key: `${c.id}-budget`, tone: 'warning', label: 'Budget', text: `${c.campaign_name} has used ${Math.round((sp / bu) * 100)}% of its budget` });
      if (c.status === 'paused' && sp) list.push({ key: `${c.id}-paused`, tone: 'neutral', label: 'Paused', text: `${c.campaign_name} is paused after spending ${inr(sp)}` });
    });
    bal.forEach(b => { const [word, tone] = standing(b); if (tone !== 'success') list.push({ key: `bal-${b.id}`, tone, label: 'Ad funds', text: `${b.clientName}, ${b.label}: ${word.toLowerCase()}${b.estimate.days !== null ? `, lasts ${lasts(b.estimate).toLowerCase()}` : ''}` }); });
    return list;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rows, bal]);

  const retainers = state.clients.filter(c => (clientF === 'all' ? rows.some(r => r.client_id === c.id) : c.id === clientF)).reduce((a, c) => a + (c.monthlyRetainerINR || 0), 0); // 0 when the server withholds client money or none is recorded: then there is no card
  const clientsWithCampaigns = [...new Set(campaigns.map(c => c.client_id))];

  return (
    <div className="mx-auto w-full max-w-[1600px] flex flex-col gap-4 pb-10">
      <PageHeader
        title="Performance marketing"
        subtitle="Campaign figures recorded in IGT OS: spend, leads and budget. They are written down by people; spend read from the ad platforms is under Ad funds."
        actions={<Tabs label="Platform" value={tab} onChange={setTab} tabs={[{ key: 'overview', label: 'Overview' }, ...types.map(t => ({ key: t, label: PLATFORM_LABEL[t] ?? t }))]} />}
      />

      <section aria-label="Data sources" className="flex flex-wrap items-center gap-x-5 gap-y-2 text-meta text-[var(--c-text-2)]">
        <span className="flex items-center gap-2">Campaign figures <ProvenanceBadge kind="DATABASE" note="Entered in IGT OS by the team; not verified against the ad platform" /> manually entered, no sync timestamp</span>
        {['meta_ads', 'google_ads', 'instagram', 'youtube'].map(key => {
          const p = registry.providers?.find(x => x.key === key);
          const kind: Provenance = !p ? 'UNKNOWN' : p.status === 'HEALTHY' ? 'LIVE API' : p.status === 'DEGRADED' || p.status === 'ERROR' ? 'UNKNOWN' : 'ACCESS REQUIRED';
          const label = p?.label || ({ meta_ads: 'Meta Ads', google_ads: 'Google Ads', instagram: 'Instagram', youtube: 'YouTube' } as Record<string, string>)[key];
          const note = !p ? (registry.error || 'Integration status is visible to operations and leadership') : `${p.status.replace('_', ' ').toLowerCase()}${p.adapter === 'not_built' ? ' - adapter not built' : ''}${p.missingConfig.length ? ` - needs ${p.missingConfig.join(', ')}` : ''}`;
          return <span key={key} className="flex items-center gap-2">{label} <ProvenanceBadge kind={kind} note={note} /></span>;
        })}
      </section>

      {loading && <p className="text-body text-[var(--c-text-2)]" role="status">Loading…</p>}
      {error && <p role="alert" className="rounded-[var(--radius-card)] border px-4 py-3 text-body" style={{ color: 'var(--c-error)', borderColor: 'var(--c-error)' }}>Unavailable: {error}. These figures are not zero - they could not be loaded.</p>}

      {!loading && !error && (
        <>
          <FilterBar onReset={() => { setClientF('all'); setStatusF('all'); }} active={clientF !== 'all' || statusF !== 'all'}>
            <SelectField label="Client" value={clientF} onChange={setClientF}>
              <option value="all">All clients</option>{clientsWithCampaigns.map(id => <option key={id} value={id}>{clientName(id)}</option>)}
            </SelectField>
            <SelectField label="Status" value={statusF} onChange={setStatusF}>
              <option value="all">All statuses</option>{['running', 'planned', 'paused', 'completed'].map(s => <option key={s} value={s}>{s[0].toUpperCase() + s.slice(1)}</option>)}
            </SelectField>
          </FilterBar>

          <section aria-label="Summary" className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">
            <KpiCard label="Recorded spend" value={withSpend.length ? inr(spend) : null} hint={`${withSpend.length} of ${rows.length} campaigns`} tone="primary" source="Database · sum of spend entered per campaign (media spend only)" />
            <KpiCard label="Budget used" value={budgetUsed != null ? `${Math.round(budgetUsed)}%` : null} hint={budgeted.length ? `${budgeted.length} with budget + spend` : 'no budget + spend pairs'} tone={budgetUsed != null && budgetUsed >= BUDGET_WARN_PCT ? 'warning' : 'neutral'} source="Derived · spend ÷ budget, campaigns with both recorded" />
            <KpiCard label="Leads" value={rows.some(c => num(c.leads) != null) ? int(leadsAll) : null} hint="platform-reported" source="Database · leads entered per campaign" />
            <KpiCard label="Cost per lead" value={cpl != null ? inr(cpl) : null} hint="spend ÷ leads" source="Derived · campaigns with both spend and leads" />
            <KpiCard label="Conversions" value={rows.some(c => num(c.conversions) != null) ? int(conversions) : null} hint="platform events, not visits" source="Platform-reported conversion events. Not hospital-attended appointments." />
            {retainers > 0 && <KpiCard label="Agency retainers" value={inr(retainers)} hint="separate from ad spend" source="Client retainers are the agency fee and are never added to media spend" />}
          </section>

          <div className="grid grid-cols-1 gap-4 xl:grid-cols-12">
            <div className="xl:col-span-7 min-w-0">
              <Panel id="funnel" title="Platform-reported funnel" subtitle="Impressions to conversions as recorded per campaign. Attended appointments need clinic data and are not connected." bodyClassName="p-4 md:p-5">
                {funnel[0][1] === 0 && funnel[1][1] === 0 ? <p className="text-body text-[var(--c-text-2)]">No impression or click data recorded for this selection.</p> : (
                  <ol className="flex flex-col gap-3">
                    {funnel.map(([label, n], i) => {
                      const prev = i > 0 ? funnel[i - 1][1] : null;
                      const rate = prev && prev > 0 ? (n / prev) * 100 : null;
                      const widthPct = funnel[0][1] > 0 ? Math.max(0.5, (n / funnel[0][1]) * 100) : 0;
                      return (
                        <li key={label} className="grid grid-cols-[6.5rem_1fr_auto] items-center gap-3">
                          <span className="text-label text-[var(--c-text-2)]">{label}</span>
                          <span className="h-5 rounded-[6px] bg-[var(--c-surface-2)] overflow-hidden" role="img" aria-label={`${label}: ${int(n)}`}><span className="block h-full rounded-[6px]" style={{ width: `${widthPct}%`, background: i === 3 ? 'var(--c-primary)' : 'color-mix(in srgb, var(--c-primary) ' + (35 + i * 15) + '%, var(--c-surface-2))' }} /></span>
                          <span className="text-label tabular text-[var(--c-text)] whitespace-nowrap min-w-[8.5rem] text-right"><span className="font-semibold">{int(n)}</span>{rate != null && <span className="text-[var(--c-text-3)]"> · {rate < 10 ? rate.toFixed(1) : Math.round(rate)}% of {funnel[i - 1][0].toLowerCase()}</span>}</span>
                        </li>
                      );
                    })}
                    <li className="grid grid-cols-[6.5rem_1fr_auto] items-center gap-3 border-t border-dashed border-[var(--c-border-strong)] pt-3">
                      <span className="text-label text-[var(--c-text-2)]">Attended</span>
                      <span className="text-meta text-[var(--c-text-3)]">Not available: needs confirmed visits from the clinic system</span>
                      <ProvenanceBadge kind="ACCESS REQUIRED" />
                    </li>
                  </ol>
                )}
              </Panel>
            </div>
            <div className="xl:col-span-5 min-w-0">
              <Panel id="issues" title="Needs attention" subtitle={`${issues.length} derived from recorded figures`} bodyClassName="p-0">
                {issues.length === 0 ? <p className="px-5 py-6 text-body text-[var(--c-text-2)]">No issues found in the recorded figures.</p> : (
                  <ul className="divide-y divide-[var(--c-border)] max-h-[340px] overflow-y-auto">
                    {issues.map(i => (
                      <li key={i.key} className="flex items-start gap-3 px-4 md:px-5 py-2.5">
                        <span className="mt-0.5 shrink-0"><StatusChip tone={i.tone}>{i.label}</StatusChip></span>
                        <span className="text-label text-[var(--c-text)]">{i.text}</span>
                      </li>
                    ))}
                  </ul>
                )}
              </Panel>
            </div>
          </div>

          <Panel id="campaigns" title="Campaign scorecard" subtitle="Goals are not recorded yet, so attainment is not shown" bodyClassName="p-0">
            {rows.length === 0 ? (
              <p className="px-5 py-6 text-body text-[var(--c-text-2)]">No campaigns recorded{tab !== 'overview' ? ` for ${PLATFORM_LABEL[tab] ?? tab}` : ''}.</p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full min-w-[920px] border-collapse text-left">
                  <thead className="sticky top-0 bg-[var(--c-surface)]"><tr className="border-b border-[var(--c-border)] text-meta text-[var(--c-text-3)]">
                    <th scope="col" className="px-5 py-2.5 font-medium">Campaign</th>
                    <th scope="col" className="px-3 py-2.5 font-medium">Client</th>
                    <th scope="col" className="px-3 py-2.5 font-medium">Status</th>
                    <th scope="col" className="px-3 py-2.5 font-medium text-right">Budget</th>
                    <th scope="col" className="px-3 py-2.5 font-medium text-right">Spend</th>
                    <th scope="col" className="px-3 py-2.5 font-medium min-w-[110px]">Budget used</th>
                    <th scope="col" className="px-3 py-2.5 font-medium text-right">Leads</th>
                    <th scope="col" className="px-3 py-2.5 font-medium text-right" title="Derived: spend ÷ leads">CPL</th>
                    <th scope="col" className="px-3 py-2.5 font-medium text-right">Impressions</th>
                    <th scope="col" className="px-5 py-2.5 font-medium">Goal</th>
                  </tr></thead>
                  <tbody>
                    {rows.map(c => {
                      const sp = num(c.spend_inr), ld = num(c.leads), bu = num(c.budget_inr);
                      const used = bu && sp != null ? (sp / bu) * 100 : null;
                      return (
                        <tr key={c.id} className="border-b border-[var(--c-border)] last:border-0 hover:bg-[var(--c-hover)] transition-colors duration-[var(--dur-fast)]">
                          <td className="px-5 py-3 max-w-[260px]"><div className="text-body font-medium text-[var(--c-text)] truncate">{c.campaign_name}</div><div className="text-meta text-[var(--c-text-3)]">{PLATFORM_LABEL[c.campaign_type] ?? c.campaign_type}</div></td>
                          <td className="px-3 py-3 text-body text-[var(--c-text-2)] max-w-[200px] truncate">{clientName(c.client_id)}</td>
                          <td className="px-3 py-3"><StatusChip tone={STATUS_TONE[c.status] ?? 'neutral'}>{c.status[0].toUpperCase() + c.status.slice(1)}</StatusChip></td>
                          <td className="px-3 py-3 text-right text-body tabular text-[var(--c-text-2)]">{bu != null ? inr(bu) : '—'}</td>
                          <td className="px-3 py-3 text-right text-body tabular text-[var(--c-text)]">{sp != null ? inr(sp) : '—'}</td>
                          <td className="px-3 py-3">{used != null ? (
                            <div className="flex items-center gap-2"><span className="h-1.5 w-16 rounded-full bg-[var(--c-surface-2)] overflow-hidden" role="img" aria-label={`${Math.round(used)}% of budget used`}><span className="block h-full rounded-full" style={{ width: `${Math.min(100, used)}%`, background: used >= BUDGET_WARN_PCT ? 'var(--c-warning)' : 'var(--c-primary)' }} /></span><span className="text-meta tabular text-[var(--c-text-2)]">{Math.round(used)}%</span></div>
                          ) : <span className="text-[var(--c-text-3)]">—</span>}</td>
                          <td className="px-3 py-3 text-right text-body tabular text-[var(--c-text)]">{ld != null ? int(ld) : '—'}</td>
                          <td className="px-3 py-3 text-right text-body tabular text-[var(--c-text)]">{sp != null && ld ? inr(sp / ld) : '—'}</td>
                          <td className="px-3 py-3 text-right text-body tabular text-[var(--c-text-2)]">{c.impressions != null ? int(Number(c.impressions)) : '—'}</td>
                          <td className="px-5 py-3 text-meta text-[var(--c-text-3)] whitespace-nowrap">Not set</td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </Panel>

          {canSeeBalances && <Panel id="balances" title="Ad funds" subtitle="How long the money lasts is an estimate from the recorded spend" actions={<Link href="/ad-budget" className="btn-secondary btn-sm">Open ad funds</Link>} bodyClassName="p-4 md:p-5">
            {bal.length === 0 ? <p className="text-body text-text-2">No ad account is recorded for this selection.</p> : (
              <ul className="ws-kv">{bal.map(b => { const [word, tone] = standing(b); return (
                <li key={b.id} className="flex flex-wrap items-center justify-between gap-3 border-b border-border py-2 last:border-0"><span className="min-w-0"><Link href={`/ad-budget?account=${b.id}`} className="font-medium underline-offset-2 hover:underline">{b.clientName}, {b.label}</Link><small className="block text-label text-text-2">{b.check ? `${money(b.check.amount, b.currency)}${b.billingMode === 'postpaid' ? ' owed' : ' left'}` : 'No balance recorded'}. {lasts(b.estimate)}</small></span><StatusChip tone={tone}>{word}</StatusChip></li>); })}</ul>)}
          </Panel>}
        </>
      )}
    </div>
  );
}
