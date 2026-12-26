/** Initials in a soft emerald circle. Decorative: always sits beside, or inside a control labelled with, the person's name. */
export default function Avatar({ name, size = 26 }: { name: string; size?: number }) {
  const initials = name.split(' ').filter(Boolean).map(w => w[0]).slice(0, 2).join('').toUpperCase();
  return <span aria-hidden className="avatar" style={{ width: size, height: size }}>{initials || '?'}</span>;
}
