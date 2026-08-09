import type { Metadata } from 'next';
import { Inter } from 'next/font/google';
import './globals.css';

const inter = Inter({
  subsets: ['latin'],
  variable: '--font-inter',
  display: 'swap',
});

export const metadata: Metadata = {
  title: { default: 'Resonance AI — Career Pipeline', template: '%s | Resonance AI' },
  description:
    'AI-powered resume analysis, job matching, bullet rewriting, and mock interview platform.',
  keywords: ['resume', 'AI', 'career', 'job matching', 'mock interview', 'resume rewriter'],
  openGraph: {
    type: 'website',
    title: 'Resonance AI',
    description: 'Your AI-powered career co-pilot',
    siteName: 'Resonance AI',
  },
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className={inter.variable}>
      <body>{children}</body>
    </html>
  );
}
