import { clip, Refusal } from './hrPeople';

// The access register, handover notes and plans describe accounts; they must never hold the keys to them.
// This refuses text that looks like a password, key, one-time code or a link with a credential in it. It is a safety net, not a scanner:
// the forms also say so, and nothing here is ever logged.
const RULES: RegExp[] = [
  /\b(pass(word|code|phrase)?|pwd|pw|secret|otp|pin|cvv|token|credential|api[ _-]?key|access[ _-]?key|private[ _-]?key|client[ _-]?secret|(recovery|backup|verification|security|2fa|login)[ _-]?codes?)\b\s*(is\b|are\b|was\b|:|=|->|–|-)\s*\S{3,}/i,
  /\b(otp|pin|passcode|code)\b\W{0,3}\d{4,8}\b/i,
  /-----BEGIN [A-Z ]*(PRIVATE KEY|CERTIFICATE)/,
  /\b(sk-[\w-]{12,}|sk_(live|test)_\w{8,}|AKIA[0-9A-Z]{12,}|AIza[\w-]{20,}|ya29\.[\w-]{10,}|EAA[A-Za-z0-9]{20,}|gh[opsu]_\w{20,}|github_pat_\w{20,}|glpat-[\w-]{12,}|xox[abprs]-[\w-]{10,}|eyJ[\w-]{10,}\.[\w-]{5,})/,
  /[a-z][a-z0-9+.-]*:\/\/[^\s/@:]+:[^\s/@]+@/i,
  /[?&#](access_?token|token|key|api_?key|password|pwd|secret|code|signature|sig)=[^&\s]{4,}/i,
];
/** An unbroken run of 16+ characters that keeps switching between letters and digits in both cases, outside links and email addresses. */
const looksRandom = (s: string) => s.split(/\s+/).filter(w => !/^https?:\/\//i.test(w) && !/^[^@\s]+@[\w.-]+\.\w+$/.test(w)).flatMap(w => w.split(/[-._/]/))
  .some(w => w.length >= 16 && /[a-z]/.test(w) && /[A-Z]/.test(w) && (w.match(/\d[A-Za-z]|[A-Za-z]\d/g) ?? []).length >= 3);
export const looksSecret = (v: unknown) => typeof v === 'string' && (RULES.some(r => r.test(v)) || looksRandom(v));
export const NO_SECRETS = 'This looks like a password, key or code. Never write one here: keep it in the password manager and note only the name of its entry.';
/** Free text for these records: trimmed, shortened, and refused when it looks like a secret. */
export function safeText(v: unknown, max: number): string | null {
  if (looksSecret(v)) throw new Refusal(400, NO_SECRETS);
  return clip(v, max);
}
