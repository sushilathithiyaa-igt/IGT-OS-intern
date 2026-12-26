// Server-only. Meeting content leaves IGT OS only when the server says MEETING_AI_ENABLED=yes.
import { NextRequest, NextResponse } from 'next/server';
import { requireAiUser } from '@/lib/aiGuard';

export const meetingAiOn = () => process.env.MEETING_AI_ENABLED === 'yes';
/** Refuses when the switch is off, then checks who is asking. */
export async function meetingAiDenied(req: NextRequest | Request): Promise<NextResponse | null> {
  if (!meetingAiOn()) return NextResponse.json({ error: 'Reading meetings with AI is switched off.' }, { status: 503 });
  return requireAiUser(req);
}
