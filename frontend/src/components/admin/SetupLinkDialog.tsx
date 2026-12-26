'use client';

import { useState } from 'react';
import { Check, Copy, KeyRound } from 'lucide-react';
import Dialog from '@/components/ui/Dialog';
import type { Invitation } from '@/lib/adminApi';

const HEADLINE = { invite: 'Invitation ready', reset: 'Access reset', reactivate: 'Employee reactivated' } as const;

// Shows a single-use setup link ONCE. There is no password anywhere in this flow: the employee chooses their own through the link.
export default function SetupLinkDialog({ name, kind, invitation, onClose }: { name: string; kind: keyof typeof HEADLINE; invitation: Invitation; onClose: () => void }) {
  const [copied, setCopied] = useState(false);
  const [hours] = useState(() => Math.round((new Date(invitation.expiresAt).getTime() - Date.now()) / 3600e3)); // fixed when the dialog opens
  async function copy() {
    try { await navigator.clipboard.writeText(invitation.setupUrl); setCopied(true); setTimeout(() => setCopied(false), 2500); }
    catch { /* clipboard blocked: the field below stays selectable */ }
  }
  return (
    <Dialog title={`${HEADLINE[kind]} · ${name}`} onClose={onClose} size="md"
      subtitle={`Single-use link, valid for about ${hours} hours`}
      footer={<button type="button" className="btn-primary h-10" onClick={onClose} data-autofocus>I have shared the link</button>}>
      <div className="space-y-4">
        <p className="flex items-start gap-2 text-body text-[var(--c-text-2)]">
          <KeyRound className="mt-0.5 h-4 w-4 shrink-0 text-[var(--c-primary)]" aria-hidden />
          {kind === 'invite'
            ? `${name.split(' ')[0]} opens this link and chooses their own password. No password is created, stored or shown here.`
            : `${name.split(' ')[0]}’s previous password no longer works and every signed-in session was ended. They choose a new password through this link.`}
        </p>
        <div>
          <label htmlFor="setup-link" className="text-label font-medium text-[var(--c-text-2)]">Setup link</label>
          <div className="mt-1 flex gap-2">
            <input id="setup-link" readOnly value={invitation.setupUrl} onFocus={e => e.currentTarget.select()} className="input-base min-w-0 flex-1 font-mono text-[12px]" />
            <button type="button" onClick={copy} className="btn-outlined h-10 shrink-0" aria-live="polite">
              {copied ? <><Check className="h-4 w-4" aria-hidden />Copied</> : <><Copy className="h-4 w-4" aria-hidden />Copy</>}
            </button>
          </div>
        </div>
        <ul className="list-disc space-y-1 pl-5 text-meta text-[var(--c-text-3)]">
          <li>This link is shown once. Closing this window cannot bring it back; issue a new link if it is lost (the old one then stops working).</li>
          <li>Send it only to {name.split(' ')[0]}, through a private channel. Anyone holding the link can set the password until it is used or expires.</li>
          <li>Email delivery is not configured in this environment, so sharing the link is manual.</li>
        </ul>
      </div>
    </Dialog>
  );
}
