import { Router, Request, Response } from 'express';

const router = Router();

interface HeroContent {
  headline_white: string;
  headline_green: string;
  subtitle: string;
  dashboard_message: string;
}

// Daily cache per role — 6 entries max, auto-stale next day
export const heroCache = new Map<string, HeroContent>();

// ── ROLE KEY RESOLVER ──────────────────────────────────────────────────────
export function resolveRoleKey(role: string, department: string): string {
  if (role === 'admin' || role === 'super_admin') return 'leadership';
  const d = (department || '').toLowerCase();
  if (d.includes('design') || d.includes('creative'))      return 'design';
  if (d.includes('tech') || d.includes('dev') || d.includes('ai')) return 'dev';
  if (d.includes('marketing') || d.includes('performance')) return 'marketing';
  if (d.includes('video'))                                  return 'video';
  if (d.includes('sales') || d.includes('bde'))             return 'sales';
  if (role === 'ops')                                       return 'leadership';
  return 'leadership';
}

// ── ROLE BLOCKS ────────────────────────────────────────────────────────────
export const ROLE_BLOCKS: Record<string, string> = {
  leadership: `VIEWER: leadership and operations: what is on track, what is at risk, what needs a decision`,
  design: `VIEWER: a designer: craft and the effect of one good creative`,
  dev: `VIEWER: a developer: building things that work and shipping them`,
  marketing: `VIEWER: a performance marketer: budgets, leads and learning from results`,
  video: `VIEWER: a video editor: pace, story and the finished cut`,
  sales: `VIEWER: a sales person: follow-ups and new clients`,
};

// ── PROMPT BUILDER ─────────────────────────────────────────────────────────
export function buildPrompt(roleKey: string, day: string, date: string): string {
  const dayEnergy: Record<string, string> = {
    Monday:    'New week. Set the tone. Start strong and set the trajectory.',
    Tuesday:   'Deep execution day. This is where the real work happens.',
    Wednesday: 'Mid-week. Don\'t lose the momentum. Keep pushing.',
    Thursday:  'Build toward the close. Thursday outcomes define the week.',
    Friday:    'Deliver everything. Ship. Celebrate what got done.',
    Saturday:  'The hustle others skip. IGT shows up anyway.',
    Sunday:    'Reflect. Plan. Come back Monday sharper than you left.',
  };

  return `You are the daily content engine for IGT OS — the internal operating system of Invictus Global Tech Pvt. Ltd.

ABOUT THE COMPANY:
- A digital marketing agency: performance marketing, social media, video, design and web development

\${ROLE_BLOCKS[roleKey]}

TODAY IS: \${day}, \${date}
Day energy: \${dayEnergy[day] || 'Make it count.'}

YOUR TASK:
Generate a HEADLINE (two lines), SUBTITLE, and DASHBOARD_MESSAGE for the viewer above.

OUTPUT RULES — READ CAREFULLY:

1. HEADLINE_WHITE (2–4 words): Opens the statement. Strong. Declarative.
2. HEADLINE_GREEN (2–4 words): The payoff. Punchy. Memorable.
   Together they form ONE complete thought that could ONLY be shown to this specific role.
   If you read the headline and think "this could be for any job at any company" — it's wrong. Rewrite it.

3. SUBTITLE (14–20 words):
   Written from inside IGT. Specific to this role's actual work.
   Reference what this person actually does — not what the agency does as a whole.
   Rotate across: campaigns, creatives, deals, builds, edits, leads — whatever is real for this role.

4. DASHBOARD_MESSAGE (max 28 words):
   This appears under "Good morning, [Name]." on their personal dashboard.
   Must feel like a direct message to that specific person.
   Practical + motivating. Not generic. Not applicable to any other role.

ABSOLUTE FORBIDDEN:
- "Your agency, fully in control." — never produce this. It is a placeholder, not a message.
- Any headline that works for all 6 roles equally — that means it's generic
- "teamwork makes the dream work", "believe in yourself", "you've got this", "let's go"
- Anything that sounds like a motivational poster

TONE: Warm, grounded, agency-proud. Authentic Indian voice. Real — like a colleague wrote it.
The team should read it and think: "Yes. That is exactly what today is about for me."

Return ONLY this JSON — nothing else, no markdown:
{"headline_white":"...","headline_green":"...","subtitle":"...","dashboard_message":"..."}`;
}

export const fallbacks: Record<string, HeroContent> = {
  leadership: { headline_white: 'Lead today.',         headline_green: 'The rest follows.',       subtitle: 'Revenue, team health, and client retention — every number this week starts with a decision you make today.', dashboard_message: "Three client reviews due this week. The agency's direction is yours to set." },
  design:     { headline_white: 'Your design',         headline_green: 'fills waiting rooms.',    subtitle: 'One creative you finish today will be the first impression a patient has of a brand that trusted IGT.', dashboard_message: "Client creatives in queue. Design like someone's decision depends on it — because it does." },
  dev:        { headline_white: 'Build something',     headline_green: 'permanent today.',        subtitle: 'Every line you push is WhatsNexus growing or a client site working — both are part of what IGT owns.', dashboard_message: "WhatsNexus feature queue is open. What you ship today stays in production." },
  marketing:  { headline_white: 'Every rupee',         headline_green: 'must earn its place.',    subtitle: 'The campaign you optimize today could send qualified leads to a hospital that needs every single one of them.', dashboard_message: "Check your CPAs before standup. Your campaign data is the truth the whole team sees this week." },
  video:      { headline_white: 'One great edit.',     headline_green: "That's all it takes.",   subtitle: 'The reel you deliver today is the first thing a patient, gym member, or student will ever see of that brand.', dashboard_message: "Reels in queue. Deliver the way clients remember — on time, no compromise on craft." },
  sales:      { headline_white: "Deals don't close",  headline_green: 'themselves.',             subtitle: "Every follow-up you send today is a retainer conversation — the agency's next six months run through your pipeline.", dashboard_message: "Make three meaningful connections before noon. Your pipeline is what the whole agency's growth depends on." },
};

// ── ROUTE HANDLER ──────────────────────────────────────────────────────────
router.get('/', async (req: Request, res: Response) => {
  const user       = (req as any).user;
  const roleKey    = resolveRoleKey(user?.role || 'team', user?.department || '');
  const today      = new Date();
  const dateKey    = today.toISOString().split('T')[0];
  const cacheKey   = `${dateKey}_${roleKey}`;

  if (heroCache.has(cacheKey)) {
    return res.json({ success: true, data: heroCache.get(cacheKey)!, error: null });
  }

  const day  = today.toLocaleDateString('en-IN', { weekday: 'long' });
  const date = today.toLocaleDateString('en-IN', { day: 'numeric', month: 'long', year: 'numeric' });

  try {
    const response = await fetch('https://api.openai.com/v1/chat/completions', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${process.env.OPENAI_API_KEY}`,
      },
      body: JSON.stringify({
        model: 'gpt-4o',
        max_tokens: 380,
        temperature: 0.85,
        messages: [
          { role: 'system', content: 'Generate role-specific daily content for IGT OS. Return only valid JSON.' },
          { role: 'user', content: buildPrompt(roleKey, day, date) },
        ],
      }),
    });

    const data: any = await response.json();
    const raw     = data.choices?.[0]?.message?.content || '';
    const parsed: HeroContent = JSON.parse(raw.replace(/```json|```/g, '').trim());

    heroCache.set(cacheKey, parsed);
    return res.json({ success: true, data: parsed, error: null });

  } catch (err) {
    return res.json({ success: true, data: fallbacks[roleKey] || fallbacks.leadership, error: null });
  }
});

export default router;
