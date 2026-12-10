import { type ReactNode } from 'react';
import type { Metadata, Viewport } from 'next';
import NavbarClient from './components/NavbarClient';
import FooterClient from './components/FooterClient';
import DarkModeToggle from './components/DarkModeToggle';
import InstallProvider from './components/InstallProvider';
import KaTeXLoader from './components/KaTeXLoader';
import AnimationEngine from './components/AnimationEngine';
import './globals.css';

export const metadata: Metadata = {
  metadataBase: new URL('https://lamt.net'),
  alternates: {
    canonical: './',
  },
  title: {
    default: 'Los Angeles Math Tournament (LAMT Gold 2027)',
    template: '%s · LAMT',
  },
  description:
    'Official website for the Los Angeles Math Tournament (LAMT Gold 2027) at UCLA on Saturday, February 27, 2027. Free in-person math competition for high school and middle school students.',
  applicationName: 'LAMT',
  icons: {
    icon: [
      { url: '/favicon.ico' },
      { url: '/favicon-32.png', sizes: '32x32', type: 'image/png' },
    ],
    apple: [{ url: '/apple-touch-icon.png', sizes: '180x180' }],
  },
  openGraph: {
    type: 'website',
    siteName: 'Los Angeles Math Tournament',
    title: 'Los Angeles Math Tournament (LAMT Gold 2027)',
    description:
      'Official website for the Los Angeles Math Tournament (LAMT Gold 2027) at UCLA on Saturday, February 27, 2027. Free in-person math competition for high school and middle school students.',
    images: [{ url: '/og.png', width: 1200, height: 630, alt: 'LAMT' }],
  },
  twitter: {
    card: 'summary_large_image',
    title: 'Los Angeles Math Tournament (LAMT Gold 2027)',
    description:
      'Official website for the Los Angeles Math Tournament (LAMT Gold 2027) at UCLA on Saturday, February 27, 2027. Free in-person math competition for high school and middle school students.',
    images: ['/og.png'],
  },
};

export const viewport: Viewport = {
  themeColor: [
    { media: '(prefers-color-scheme: light)', color: '#2774AE' },
    { media: '(prefers-color-scheme: dark)', color: '#000000' },
  ],
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en" suppressHydrationWarning>
      <head>
        <script
          dangerouslySetInnerHTML={{
            __html: `(function(){try{if(!window.location.pathname.startsWith('/live')&&localStorage.getItem('lamt-theme')==='dark')document.documentElement.classList.add('dark');}catch(e){}})();`,
          }}
        />
      </head>
      <body className="flex min-h-dvh flex-col transition-colors duration-300">
        <KaTeXLoader />
        <AnimationEngine />
        <InstallProvider>
          <NavbarClient />
          <DarkModeToggle />
          <main className="flex-1">{children}</main>
          <FooterClient />
        </InstallProvider>
      </body>
    </html>
  );
}
