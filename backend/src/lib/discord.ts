import { alertsOn } from './outside';

// Posts to a Discord channel via an incoming webhook — same one-way, channel-only model
// as googleChat.ts (no DMs; posts under the webhook's own configured name/avatar, not a
// real person). No-ops (with a warning) until the relevant env var is set, so callers
// never need to guard against it being missing.

export async function postAttendanceAlertDiscord(message: string): Promise<void> {
  if (!alertsOn()) return; // see lib/outside.ts
  const webhookUrl = process.env.ATTENDANCE_WEBHOOK_URL;
  if (!webhookUrl) {
    console.warn('[discord] ATTENDANCE_WEBHOOK_URL not configured, skipping alert:', message);
    return;
  }

  try {
    const res = await fetch(webhookUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ content: message }),
    });
    if (!res.ok) {
      console.error('[discord] Webhook responded with', res.status, await res.text());
    }
  } catch (error: any) {
    console.error('[discord] Failed to post attendance alert:', error);
  }
}
