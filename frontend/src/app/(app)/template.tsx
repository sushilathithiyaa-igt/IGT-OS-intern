'use client';

export default function Template({ children }: { children: React.ReactNode }) {
  // No artificial loading delay (anti-slop rule): render instantly with a short (160ms) fade.
  // Data fetching triggers real Suspense boundaries if needed.
  return (
    <div className="page-enter h-full">
      {children}
    </div>
  );
}
