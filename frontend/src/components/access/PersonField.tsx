'use client';

import { useState } from 'react';
import { INPUT, Lbl } from '@/components/hr/shared';
import { useApp } from '@/contexts/AppContext';

/** An active employee, or (when allowed) the name of somebody outside the company. Sends `<name>Id` and `<name>Name`. */
export default function PersonField({ name, label, hint, id = '', outside, current, exclude = [], required, autoFocus }: {
  name: string; label: string; hint?: string; id?: string | null; outside?: boolean; current?: string | null; exclude?: (string | null | undefined)[]; required?: boolean; autoFocus?: boolean;
}) {
  const { state } = useApp(), [value, setValue] = useState(id || (outside && current ? '*' : ''));
  const people = state.teamMembers.filter(m => !exclude.includes(m.id) && ((m.accountStatus ?? 'active') === 'active' || m.id === id)).sort((a, b) => a.name.localeCompare(b.name));
  return (
    <>
      <Lbl label={label} hint={hint}><select name={`${name}Id`} value={value} onChange={e => setValue(e.target.value)} required={required} className={INPUT} data-autofocus={autoFocus || undefined}>
        <option value="">{required ? 'Choose' : 'Not recorded'}</option>{outside && <option value="*">Someone outside IGT OS</option>}{people.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}</select></Lbl>
      {value === '*' && <Lbl label={`${label}: name`}><input name={`${name}Name`} required maxLength={120} defaultValue={id ? '' : current ?? ''} className={INPUT} /></Lbl>}
    </>
  );
}
export const personFrom = (f: FormData, name: string) => { const id = String(f.get(`${name}Id`) ?? ''); return id === '*' ? { name: String(f.get(`${name}Name`) ?? '') } : { userId: id || null }; };
