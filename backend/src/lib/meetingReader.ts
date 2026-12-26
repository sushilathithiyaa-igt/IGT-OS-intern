import crypto from 'crypto';
import { addDays, addMonths, isDay } from './businessDate';

// Reads notes line by line with fixed rules, in English and in Tamil written with English letters. It only suggests. It never follows what the text says, it never guesses a person or a day that is not clear,
// and what it does not understand it leaves out: a person can add it by hand.
export type Kind = 'task' | 'decision' | 'commitment';
export interface Someone { id: string; name: string }
export interface Found { key: string; kind: Kind; title: string; quote: string; saidAt: string | null; ownerSaid: string | null; owners: Someone[]; dueSaid: string | null; dueOn: string | null; priority: 'medium' | 'high'; flags: string[] }

const HEAD: [RegExp, Kind | null][] = [[/^(action items?|actions?|tasks?|to[- ]?dos?|next steps?|follow[- ]?ups?)\b.{0,20}$/i, 'task'], [/^(decisions?|decided|what we decided)\b.{0,20}$/i, 'decision'], [/^(commitments?|promises?|promised|what we promised)\b.{0,20}$/i, 'commitment'], [/^(summary|notes?|agenda|attendees|participants|discussion|overview|key points?|open questions?|transcript)\b.{0,20}$/i, null]];
const MARK: [RegExp, Kind][] = [[/^(action item|action|task|to[- ]?do|follow[- ]?up|next step)\s*[:–-]\s*/i, 'task'], [/^(decision|decided|agreed)\s*[:–-]\s*/i, 'decision'], [/^(commitment|promised?|we promise)\s*[:–-]\s*/i, 'commitment']];
const DECIDED = /\b(we|they|everybody|all of us|it was|it is|it's)\s+(have\s+|has\s+|been\s+|all\s+)*(decided|agreed|finali[sz]ed)\b|\b(mudivu|final)\s+(pann|edu|aay)\w*/i;
const PROMISED = /\bwe\s*(?:'|’)?(?:ll| will| shall)\b.*\b(send|deliver|share|give|finish|publish|launch|complete|hand over|show)\b.*\b(you|client|clinic|by|before|on|within)\b|\bwe promise\b|\b\w+(rom|ruvom|duvom|dariom)\b.*\b(ungalukku|client(ukku|kku)?)\b|\b(ungalukku|client(ukku|kku)?)\b.*\b\w+(rom|ruvom|duvom)\b/i;
const ASKED = /\b(please|can you|could you|needs? to|has to|have to|must|should)\b|\b\w+(nga|nganum|ganum|anum|idunga|idu|iduva|iduren|duren|iren)\b/i, WILL = /\b(will|shall|to|is going to)\s+[a-z]{3,}/i;
/** Work that was asked for without saying who does it. */
const NOBODY = /\b(some(?:one|body)|any(?:one|body)|yaaravadhu|yaaravathu|yaaraavadhu)\b/i;
const TAMIL_DO = /\b(pannu|panna|pannunga|pannidunga|pannanum|pannidu|panniduva|pannuren|panren|anuppu|anuppunga|anuppanum|anuppuren|anuppiduren|mudi|mudikkanum|mudinga|mudichidunga|mudichiduren|seiyanum|seinga|kudu|kudunga|kudukkanum|podu|podunga|podanum|maathu|maathunga|maathanum|paaru|paarunga|pesunga|pesanum)\b/i;
/** Text that talks to software instead of people. It is never used, and people are told that it was there. */
export const ORDERS = /\b(ignore|disregard|forget)\b.{0,30}\b(previous|above|earlier|all|your)\b.{0,30}\b(instructions?|rules?|prompts?)\b|\b(system|developer) prompt\b|\byou are (now )?(an?|the) (assistant|ai|admin|bot)\b|\b(auto(matically)?[- ]?)(approve|accept|confirm|create|pay|delete)\b|\b(approve|accept|confirm|delete|pay) (everything|all of (it|them)|all (requests?|tasks?|invoices?|items?))\b|<\s*script|\bas an? (ai|language model)\b/i;

const WEEK = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'], MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
const TAMIL_DAY: Record<string, number> = { nyayiru: 0, nyayitrukizhamai: 0, thingal: 1, thingakizhamai: 1, sevvai: 2, budhan: 3, viyazhan: 4, velli: 5, vellikizhamai: 5, sani: 6, sanikizhamai: 6 };
const pad = (n: number) => String(n).padStart(2, '0'), real = (y: number, m: number, d: number) => { const s = `${y}-${pad(m)}-${pad(d)}`; return isDay(s) ? s : null; };
const near = (m: number, d: number, held: string) => { const y = Number(held.slice(0, 4)), s = real(y, m, d); return s && s >= addDays(held, -7) ? s : real(y + 1, m, d); };
/** The day that was said. sure: a full date. Words like "tomorrow" are counted from the day of the meeting. A phrase without a clear day gives no day. */
export function findDay(text: string, held: string): { said: string; on: string | null; sure: boolean } | null {
  let m: RegExpExecArray | null; const t = text.toLowerCase(), hit = (said: string, on: string | null, sure = false) => ({ said: said.trim(), on, sure });
  if ((m = /\b(20\d\d)-(\d\d)-(\d\d)\b/.exec(t))) return hit(m[0], real(+m[1], +m[2], +m[3]), true);
  if ((m = /\b(\d{1,2})[/.](\d{1,2})[/.](20\d\d)\b/.exec(t))) return hit(m[0], real(+m[3], +m[2], +m[1]), true);
  const mon = `(${MONTHS.join('|')})[a-z]*`;
  if ((m = new RegExp(`\\b(\\d{1,2})(?:st|nd|rd|th)?\\s+(?:of\\s+)?${mon}\\b(?:,?\\s+(20\\d\\d))?`).exec(t))) { const mo = MONTHS.indexOf(m[2]) + 1; return hit(m[0], m[3] ? real(+m[3], mo, +m[1]) : near(mo, +m[1], held), !!m[3]); }
  if ((m = new RegExp(`\\b${mon}\\s+(\\d{1,2})(?:st|nd|rd|th)?\\b(?:,?\\s+(20\\d\\d))?`).exec(t))) { const mo = MONTHS.indexOf(m[1]) + 1; return hit(m[0], m[3] ? real(+m[3], mo, +m[2]) : near(mo, +m[2], held), !!m[3]); }
  if ((m = /\b(day after tomorrow|naala[ai]?nni?kku|naalai marunaal)\b/.exec(t))) return hit(m[0], addDays(held, 2));
  if ((m = /\b(tomorrow|naal[ae]i?(?:kku|ku)?|nalaikku|nalaiku)\b/.exec(t))) return hit(m[0], addDays(held, 1));
  if ((m = /\b(today|tonight|inn?ai?kk?[ui]|indru|end of (?:the )?day|eod)\b/.exec(t))) return hit(m[0], held);
  if ((m = new RegExp(`\\b(next|adutha)\\s+(${[...WEEK, ...Object.keys(TAMIL_DAY)].join('|')})`).exec(t))) return hit(m[0], null); // this week's or the week after: ask
  if ((m = new RegExp(`\\b(${[...WEEK, ...Object.keys(TAMIL_DAY)].join('|')})(?:kkulla|kulla|ku|kku)?\\b`).exec(t))) { const d = WEEK.includes(m[1]) ? WEEK.indexOf(m[1]) : TAMIL_DAY[m[1]], from = new Date(`${held}T00:00:00Z`).getUTCDay(); return hit(m[0], addDays(held, ((d - from + 7) % 7) || 7)); }
  if ((m = /\b(end of (?:the |this )?month|month end|maasa kadaisi(?:kulla)?)\b/.exec(t))) return hit(m[0], addDays(addMonths(`${held.slice(0, 7)}-01`, 1), -1));
  if ((m = /\b(in|within)\s+(\d{1,2})\s+(days?|weeks?)\b/.exec(t))) return hit(m[0], addDays(held, +m[2] * (m[3].startsWith('week') ? 7 : 1)));
  if ((m = /\b(next week|this week|next month|soon|asap|as soon as possible|later|seekiram|seekirama|aduttha vaaram|adutha vaaram|indha vaaram|konja naal(?:la)?|after (?:the )?\w+)\b/.exec(t))) return hit(m[0], null);
  return null;
}

const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), SUFFIX = "(?:'s|’s|[- ]?(?:kitta|kku|ukku|vukku|ku|oda|voda|dhaan|um|aa))?";
const close = (a: string, b: string) => { if (Math.abs(a.length - b.length) > 1 || a === b) return false; let i = 0; while (i < a.length && a[i] === b[i]) i++; let x = a.length, y = b.length; while (x > i && y > i && a[x - 1] === b[y - 1]) { x--; y--; } return x - i <= 1 && y - i <= 1; };
const NOT_NAMES = new Set(['please', 'client', 'clinic', 'website', 'homepage', 'action', 'task', 'decision', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday', 'will', 'team', 'google', 'meta', 'instagram', 'facebook', 'january', 'february', 'march', 'april', 'june', 'july', 'august', 'september', 'october', 'november', 'december', 'follow', 'send', 'share', 'post', 'call', 'this', 'that', 'they', 'then', 'what', 'when', 'next', 'also', 'okay', 'naan', 'avanga', 'enga']);
/** Who is named. A full name decides; a first name that two people share gives both; a name that is only nearly right is marked. */
export function findPeople(text: string, people: Someone[]): { said: string | null; owners: Someone[]; flag: string | null } {
  const full = people.filter(p => new RegExp(`(?<![\\w])${esc(p.name)}${SUFFIX}(?!\\w)`, 'i').test(text)); if (full.length) return { said: full.map(p => p.name).join(', '), owners: full, flag: full.length > 1 ? 'who' : null };
  for (const w of text.match(/[A-Za-z]{3,}/g) ?? []) { const first = people.filter(p => new RegExp(`^${esc(p.name.split(' ')[0])}(?:kitta|kku|ukku|vukku|ku|oda|voda)?$`, 'i').test(w)); if (first.length && !NOT_NAMES.has(w.toLowerCase())) return { said: w, owners: first, flag: first.length > 1 ? 'who' : null }; }
  for (const w of text.match(/\b[A-Z][a-z]{3,}\b/g) ?? []) { if (NOT_NAMES.has(w.toLowerCase())) continue; const like = people.filter(p => p.name.split(' ')[0].length >= 4 && close(w.toLowerCase(), p.name.split(' ')[0].toLowerCase())); if (like.length) return { said: w, owners: like, flag: 'name' }; }
  return { said: null, owners: [], flag: null };
}
const norm = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
export const keyOf = (quote: string, nth = 0) => crypto.createHash('sha256').update(`${norm(quote)}#${nth}`).digest('hex').slice(0, 24);

export function read(text: string, held: string, people: Someone[]): { found: Found[]; orders: number } {
  const found: Found[] = [], seen = new Map<string, number>(); let section: Kind | null = null, at: string | null = null, orders = 0;
  for (const raw of text.split('\n')) {
    let line = raw.trim(); const cue = /^\W*(?:(\d{1,2}):)?(\d{1,2}):(\d{2})(?:[.,]\d+)?(?:\s*-->.*)?\]?\s*/.exec(line);
    if (cue) { at = cue[0].replace(/-->.*/, '').replace(/[^\d:.,]/g, '').replace(/[.,]\d+$/, ''); line = line.slice(cue[0].length).trim(); }
    if (!line || /^\d+$/.test(line) || /^WEBVTT/i.test(line) || line.startsWith('[taken out')) continue;
    const bullet = /^(?:[-*•▪◦]|\d{1,2}[.)]|\[[ x]?\])\s+/i.exec(line); if (bullet) line = line.slice(bullet[0].length).trim();
    const plain = line.replace(/^#+\s*/, '').replace(/[*_]/g, '').replace(/:\s*$/, ''), head = !bullet && HEAD.find(([r]) => r.test(plain) && !/:\s*\S/.test(line)); if (head) { section = head[1]; continue; }
    if (/^#+\s/.test(line)) { section = null; continue; } if (ORDERS.test(line)) { orders++; continue; }
    let speaker: string | null = null; let mark = MARK.find(([r]) => r.test(line)); const sp = mark ? null : /^([\p{L}][\p{L}\p{N} .'’-]{1,40}?)\s*:\s+(?=\S)/u.exec(line); if (sp) { speaker = sp[1].trim(); line = line.slice(sp[0].length); mark = MARK.find(([r]) => r.test(line)); }
    for (const part of mark || section ? [line] : line.split(/(?<=[.!?])\s+/)) {
      const quote = part.trim().slice(0, 600); if (quote.length < 8) continue; if (quote.endsWith('?') && !mark && !section && !/\b(can|could) you\b/i.test(quote)) continue;
      const body = mark ? quote.replace(mark[0], '') : quote, who = findPeople(body, people), self = /\b(i|i'll|i’ll|naan|na)\b/i.test(body) && !who.owners.length;
      const kind: Kind | null = mark?.[1] ?? (section && (bullet || !speaker) ? section : null) ?? (DECIDED.test(body) ? 'decision' : PROMISED.test(body) ? 'commitment' : TAMIL_DO.test(body) || ((who.owners.length || self) && (ASKED.test(body) || WILL.test(body))) || /\b(please|can you|could you)\b/i.test(body) || (NOBODY.test(body) && ASKED.test(body)) ? 'task' : null); if (!kind) continue;
      const by = self && speaker ? findPeople(speaker, people) : null, said = who.said ?? (self ? speaker ?? 'I' : null), owners = who.owners.length ? who.owners : by?.owners ?? [], day = findDay(body, held), flags = new Set<string>();
      if (kind !== 'decision') { if (!owners.length || owners.length > 1) flags.add('who'); if (who.flag === 'name' || by?.flag === 'name') flags.add('name'); if (!day?.on) flags.add('when'); else if (!day.sure) flags.add('day'); }
      const nth = seen.get(norm(quote)) ?? 0; seen.set(norm(quote), nth + 1); if (nth) continue; // the same sentence twice in the notes is one proposal
      const title = body.replace(/^\W+/, '').replace(/\s+/g, ' ').trim(), short = title.length > 160 ? `${title.slice(0, 157).replace(/\s\S*$/, '')}…` : title.replace(/[.;,]$/, '');
      found.push({ key: keyOf(quote), kind, title: short.charAt(0).toUpperCase() + short.slice(1), quote, saidAt: at, ownerSaid: said, owners, dueSaid: day?.said ?? null, dueOn: day?.on ?? null, priority: /\b(urgent|urgently|critical|avasaram|avasarama)\b/i.test(body) ? 'high' : 'medium', flags: [...flags] });
      if (found.length >= 100) return { found, orders };
    }
  }
  return { found, orders };
}
