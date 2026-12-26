import Image from 'next/image';
import mark from '@/assets/brand/invictus-mark.png';
import onDark from '@/assets/brand/invictus-logo-on-dark.png';
import onLight from '@/assets/brand/invictus-logo-on-light.png';

/** The Invictus Global Tech logo, from the company's own files and never redrawn or recoloured: the full logo (dark or white lettering, by theme), or the mark alone. */
export default function BrandMark({ size = 34, name = true }: { size?: number; name?: boolean }) {
  if (!name) return <Image src={mark} alt="Invictus Global Tech" width={size} height={size} unoptimized priority className="flex-none" />;
  return ([[onLight, 'brand-on-light'], [onDark, 'brand-on-dark']] as const).map(([src, className]) =>
    <Image key={className} src={src} alt="Invictus Global Tech" unoptimized priority className={`flex-none ${className}`} style={{ height: size, width: 'auto' }} />);
}
