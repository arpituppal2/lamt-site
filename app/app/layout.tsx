import type { Metadata } from 'next';
import type { ReactNode } from 'react';

export const metadata: Metadata = {
  title: 'LAMT Live App | Los Angeles Math Tournament',
  description:
    'Install the LAMT Live web app on iOS, Android, or desktop for live schedules, room assignments, campus maps, and instant push alerts.',
};

export default function AppInstallLayout({ children }: { children: ReactNode }) {
  return children;
}
