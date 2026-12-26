import { Refusal } from './hrPeople';
import { safeText } from './secretText';

/** Notes about money: no secrets, and a card number has no place in any of them. */
export const moneyText = (v: unknown, max: number) => {
  for (const run of typeof v === 'string' ? v.match(/\d(?:[ -]?\d){12,18}/g) ?? [] : []) {
    const d = run.replace(/\D/g, ''), sum = [...d].reverse().reduce((n, c, i) => n + (i % 2 ? (+c * 2 > 9 ? +c * 2 - 9 : +c * 2) : +c), 0);
    if (sum % 10 === 0) throw new Refusal(400, 'This looks like a card number. Write only the payment reference.');
  }
  return safeText(v, max);
};
export const amountOf = (v: unknown, what: string, { zero = false, minus = false } = {}) => {
  const n = v === null || v === undefined || v === '' || typeof v === 'boolean' ? NaN : Number(v);
  if (!Number.isFinite(n) || (!minus && n < 0) || (!zero && n === 0) || Math.abs(n) > 1_000_000_000 || Math.abs(n * 100 - Math.round(n * 100)) > 1e-4) throw new Refusal(400, `Enter ${what} as an amount`);
  return n;
};
