import { looksSecret } from './secretText';

// Notes from outside are untrusted text. Before anything is stored, contact details, secrets and everything about a single patient are taken out; notes that are mostly about patients are refused.
export interface Removed { contacts: number; numbers: number; secrets: number; patients: number }
const EMAIL = /[\w.+-]+@[\w-]+(\.[\w-]+)+/g, PHONE = /(?<![\d₹,.])(?:\+?\d{1,3}[\s-]?)?[6-9]\d{4}[\s-]?\d{5}(?!\d)/g, LONG = /(?<![\d₹,.])\d(?:[ -]?\d){11,18}(?!\d)/g;
const PATIENT = [/\bpatient(?:'s|’s)?\s+(?:named?|called|id|no\.?|number|age|aged|phone|mobile|address|file|record|details?)\b/i, /\b[Pp]atient\s+(?:Mrs?\.?|Ms\.?|Master|Baby)?\s*(?!Education|Care|Safety|Experience|Day|Stor|Testimonial|Review|App|Portal|Lead|Form|Journey|Awareness|Support|Week)[A-Z][a-z]{2,}/,
  /\b(?:uhid|mrn|op number|ip number|blood (?:pressure|sugar|group)|biopsy|case sheet)\b/i, /\b(?:diagnosed with|was prescribed|was admitted|surgery (?:for|of) (?:him|her|mr|mrs|ms))\b/i, /\b\d{1,3}[- ]year[- ]old\s+(?:man|woman|male|female|boy|girl|patient)\b/i];
export const MANY_PATIENTS = 3;
export function clean(text: string): { text: string; removed: Removed } {
  const removed: Removed = { contacts: 0, numbers: 0, secrets: 0, patients: 0 }, count = (k: keyof Removed, w: string) => () => { removed[k]++; return w; };
  const out = text.replace(/\r\n?/g, '\n').replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u200b-\u200f\u202a-\u202e\u2066-\u2069]/g, '').split('\n').map(line => {
    if (PATIENT.some(r => r.test(line))) { removed.patients++; return '[taken out: about a patient]'; }
    if (looksSecret(line)) { removed.secrets++; return '[taken out: looked like a password or code]'; }
    return line.replace(EMAIL, count('contacts', '[email taken out]')).replace(PHONE, count('contacts', '[phone number taken out]')).replace(LONG, count('numbers', '[number taken out]'));
  }).join('\n').replace(/\n{3,}/g, '\n\n').trim();
  return { text: out, removed };
}
