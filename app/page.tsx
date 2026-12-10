import type { Metadata } from 'next';
import SponsorsSection from './components/SponsorsSection';
import HomeClient from './components/HomeClient';
import EmailSection from './components/EmailSection';
import Image from 'next/image';
import Link from 'next/link';
import { getSponsorsByTier } from './lib/sponsors';

export const metadata: Metadata = {
  alternates: {
    canonical: '/',
  },
};


function ProofBand() {
  const facts = [
    { value: '180+', label: 'Inaugural Competitors (2026)' },
    { value: '8', label: 'California Counties Represented' },
    { value: 'Free', label: 'Registration & Competitor Lunch' },
  ];

  const shots = [
    { src: '/photos/venue-mosaic.jpg', alt: 'Competitors gathering beneath the UCLA Mathematics facade' },
    { src: '/photos/hero-hall.jpg', alt: 'Students competing inside a UCLA lecture hall during LAMT' },
    { src: '/photos/desk.jpg', alt: 'LAMT student directors managing morning check-in at UCLA' },
  ];

  return (
    <section className="border-t-4 border-[var(--ucla-gold)] bg-[var(--ucla-blue-deep)] text-white dark:bg-[#000000]">
      <div className="page-shell !py-12 md:!py-16">
        <div className="stagger-parent grid gap-8 sm:grid-cols-3">
          {facts.map((fact) => (
            <div key={fact.label} className="border-t-2 border-white/20 pt-4 sm:border-l-2 sm:border-t-0 sm:px-6 sm:pt-0 sm:first:border-l-0 sm:first:pl-0">
              <p className="text-3xl font-extrabold tabular-nums text-white md:text-4xl">{fact.value}</p>
              <p className="mt-2 text-xs font-extrabold uppercase tracking-[0.14em] text-[var(--ucla-gold)]">{fact.label}</p>
            </div>
          ))}
        </div>
        <div className="stagger-parent mt-10 grid gap-3 md:grid-cols-3">
          {shots.map((shot) => (
            <div key={shot.src} className="relative aspect-[3/2] overflow-hidden bg-black/30">
              <Image src={shot.src} alt={shot.alt} fill sizes="(max-width:768px) 100vw, 33vw" className="object-cover" />
            </div>
          ))}
        </div>
        <p className="mt-8 max-w-3xl text-sm leading-relaxed text-white/90">
          Highlights from our inaugural 2026 tournament at UCLA. Explore full exams, solutions, and standings in the{' '}
          <Link href="/archive" className="font-extrabold text-white underline underline-offset-4 decoration-[var(--ucla-gold)]">
            Archive
          </Link>
          .
        </p>
      </div>
    </section>
  );
}

const eventJsonLd = {
  '@context': 'https://schema.org',
  '@type': 'Event',
  name: 'LAMT Gold 2027 — Los Angeles Math Tournament',
  description:
    'Official website for the Los Angeles Math Tournament (LAMT Gold 2027) at UCLA on Saturday, February 27, 2027. Free in-person math competition for high school and middle school students.',
  startDate: '2027-02-27T08:00:00-08:00',
  endDate: '2027-02-27T18:00:00-08:00',
  eventStatus: 'https://schema.org/EventScheduled',
  eventAttendanceMode: 'https://schema.org/OfflineEventAttendanceMode',
  isAccessibleForFree: true,
  location: {
    '@type': 'Place',
    name: 'UCLA, Los Angeles, CA',
    address: {
      '@type': 'PostalAddress',
      addressLocality: 'Los Angeles',
      addressRegion: 'CA',
      addressCountry: 'US',
    },
  },
  organizer: {
    '@type': 'Organization',
    name: 'Los Angeles Math Tournament (LAMT)',
    url: 'https://lamt.net',
    email: 'info@lamt.net',
  },
  offers: {
    '@type': 'Offer',
    price: '0',
    priceCurrency: 'USD',
    availability: 'https://schema.org/InStock',
    url: 'https://lamt.net/',
  },
  image: ['https://lamt.net/og.png'],
  url: 'https://lamt.net/',
};

export default function HomePage() {
  const sponsorsByTier = getSponsorsByTier();

  return (
    <div>
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: JSON.stringify(eventJsonLd) }}
      />
      <HomeClient />
      <ProofBand />
      <EmailSection />
      <SponsorsSection sponsorsByTier={sponsorsByTier} />
    </div>
  );
}
