import type { Metadata, Viewport } from 'next';

export const metadata: Metadata = {
  title: {
    absolute: 'LAMT Admin',
  },
  description: 'Staff operations PWA for Los Angeles Math Tournament.',
  robots: { index: false, follow: false },
  manifest: '/manifest-admin.webmanifest',
  applicationName: 'LAMT Admin',
  appleWebApp: {
    capable: true,
    title: 'LAMT Ops',
    statusBarStyle: 'default',
  },
  icons: {
    icon: [
      { url: '/admin-icon-192.png', sizes: '192x192', type: 'image/png' },
      { url: '/admin-icon-512.png', sizes: '512x512', type: 'image/png' },
    ],
    apple: [{ url: '/admin-apple-touch-icon.png', sizes: '180x180', type: 'image/png' }],
  },
};

export const viewport: Viewport = {
  viewportFit: 'cover',
  interactiveWidget: 'resizes-content',
  themeColor: [
    { media: '(prefers-color-scheme: light)', color: '#0F2439' },
    { media: '(prefers-color-scheme: dark)', color: '#000000' },
  ],
};

export default function Layout({ children }: { children: React.ReactNode }) {
  return children;
}
