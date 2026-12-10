import type { Metadata } from 'next';

export const metadata: Metadata = {
  title: 'About',
  description: 'Mission, leadership and committees, and privacy policy for the Los Angeles Math Tournament.',
  alternates: { canonical: '/about' },
};

export default function Layout({ children }: { children: React.ReactNode }) {
  return children;
}
