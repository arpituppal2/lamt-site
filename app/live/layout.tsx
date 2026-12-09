import type { Metadata, Viewport } from 'next';

export const metadata: Metadata = {
  title: {
    absolute: 'LAMT Live',
  },
  description: 'Tournament-day schedule, live updates, rooms, campus map, and live help desk.',
  manifest: '/manifest.webmanifest',
  applicationName: 'LAMT Live',
  appleWebApp: {
    capable: true,
    title: 'LAMT Live',
    statusBarStyle: 'default',
  },
  icons: {
    icon: [
      { url: '/icon-192.png', sizes: '192x192', type: 'image/png' },
      { url: '/icon-512.png', sizes: '512x512', type: 'image/png' },
    ],
    apple: [{ url: '/apple-touch-icon.png', sizes: '180x180', type: 'image/png' }],
  },
};

export const viewport: Viewport = {
  viewportFit: 'cover',
  interactiveWidget: 'resizes-content',
  themeColor: [
    { media: '(prefers-color-scheme: light)', color: '#226FA8' },
    { media: '(prefers-color-scheme: dark)', color: '#0F2439' },
  ],
};

export default function Layout({ children }: { children: React.ReactNode }) {
  return children;
}
