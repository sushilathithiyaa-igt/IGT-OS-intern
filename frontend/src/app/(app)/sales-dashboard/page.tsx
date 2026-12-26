import { redirect } from 'next/navigation';

// The older dashboard showed estimated impressions and nothing that was saved.
export default function Page() { redirect('/sales'); }
