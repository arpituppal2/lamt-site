import type { Metadata } from 'next';

export const metadata: Metadata = {
  title: 'Rules',
  description:
    'Official policies governing competition format, academic integrity, acceptable mathematical notation, and standard mathematical conventions across all Los Angeles Math Tournament (LAMT) divisions.',
  alternates: { canonical: '/rules' },
};

export default function Layout({ children }: { children: React.ReactNode }) {
  return children;
}
