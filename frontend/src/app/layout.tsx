import type { Metadata, Viewport } from 'next';
import { Space_Grotesk, Syne } from 'next/font/google';
import './globals.css';
import { AuthProvider } from '@/contexts/AuthContext';
import { ThemeProvider } from '@/contexts/ThemeContext';
import { AppProvider } from '@/contexts/AppContext';
import { ConfirmProvider } from '@/contexts/ConfirmContext';
import CommandPalette from '@/components/layout/CommandPalette';


// The company website's own pair: Syne for headings, Space Grotesk for everything else (font stacks: --ff-heading and --ff-ui in globals.css). latin-ext carries the rupee sign.
const text = Space_Grotesk({ variable: '--nf-text', subsets: ['latin', 'latin-ext'], weight: ['400', '500', '600', '700'], display: 'swap' });
const heading = Syne({ variable: '--nf-heading', subsets: ['latin', 'latin-ext'], weight: ['600', '700'], display: 'swap' });

export const metadata: Metadata = {
  title: { default: 'Invictus OS', template: '%s — Invictus OS' },
  description: 'Agency Operations Platform for Invictus Global Tech Pvt. Ltd.',
};

export const viewport: Viewport = {
  themeColor: '#006B50',
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className={`${text.variable} ${heading.variable}`} data-theme="light" suppressHydrationWarning>
      <head>
        {/* Light is the default presentation; a stored user preference wins, applied before first paint. */}
        <script dangerouslySetInnerHTML={{ __html: "try{var t=localStorage.getItem('igt-theme');if(t==='dark'||t==='light')document.documentElement.setAttribute('data-theme',t)}catch(e){}" }} />
        {/* Anti-flash handled by ThemeProvider directly or server injection */}
        <link
          href="https://fonts.googleapis.com/css2?family=Material+Symbols+Outlined:wght,FILL,GRAD,opsz@100..700,0..1,-50..200,20..48&display=block"
          rel="stylesheet"
        />
      </head>
      <body className="h-full antialiased" style={{ background: 'var(--c-bg)', color: 'var(--c-text)' }}>
        <AuthProvider>
          <ThemeProvider>
            <ConfirmProvider>
              <AppProvider>
                {children}
                <CommandPalette />
              </AppProvider>
            </ConfirmProvider>
          </ThemeProvider>
        </AuthProvider>
      </body>
    </html>
  );
}
