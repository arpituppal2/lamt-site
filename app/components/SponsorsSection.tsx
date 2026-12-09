'use client';

import Image from 'next/image';
import type { Tier } from '../lib/sponsors';
import CopyEmailLine from './CopyEmailLine';

const TIER_CONFIG: Record<Tier, {
  label: string;
  imgHeight: number;
  borderColor: string;
}> = {
  gold: { label: 'Gold', imgHeight: 220, borderColor: '#C9A227' },
  silver: { label: 'Silver', imgHeight: 168, borderColor: '#A7A9AC' },
  bronze: { label: 'Bronze', imgHeight: 132, borderColor: '#CD7F32' },
  friends: { label: 'Friends of LAMT', imgHeight: 96, borderColor: '#2774AE' },
};

const TIER_ORDER: Tier[] = ['gold', 'silver', 'bronze', 'friends'];

export default function SponsorsSection({
  sponsorsByTier,
  showPacketCta = true,
}: {
  sponsorsByTier: Record<Tier, string[]>;
  showPacketCta?: boolean;
}) {
  const activeTiers = TIER_ORDER.filter((tier) => sponsorsByTier[tier].length > 0);

  return (
    <section id="sponsors" className="page-shell border-t-4 border-[var(--ucla-gold)] bg-[var(--color-surface)]">
      <div className="page-hero">
        <h2 className="page-title">Our Sponsors</h2>
        <p className="page-summary mt-5">
          LAMT is made possible through the generous support of our corporate partners and community sponsors.
        </p>
      </div>

      {activeTiers.length > 0 ? (
        <div className="grid gap-12">
          {activeTiers.map((tier) => {
            const { label, imgHeight } = TIER_CONFIG[tier];
            return (
              <section key={tier} className="section-row">
                <h3 className="section-title">{label}</h3>
                <div className="flex flex-wrap items-center gap-10">
                  {sponsorsByTier[tier].map((src) => (
                    <div
                      key={src}
                      className="border-2 bg-white p-5"
                      style={{ borderColor: TIER_CONFIG[tier].borderColor }}
                    >
                      <Image
                        src={src}
                        alt={`${label} sponsor`}
                        width={420}
                        height={imgHeight}
                        loading="eager"
                        unoptimized
                        style={{ height: imgHeight, width: 'auto', maxWidth: '100%' }}
                        className="object-contain"
                      />
                    </div>
                  ))}
                </div>
              </section>
            );
          })}
        </div>
      ) : (
        <div className="section-row">
          <h3 className="section-title">Sponsor Announcements</h3>
          <p className="section-copy">Sponsor announcements are coming soon.</p>
        </div>
      )}

      {showPacketCta && (
        <div className="section-row">
          <h3 className="section-title">Sponsor LAMT</h3>
          <div>
            <p className="section-copy mb-6">
              Partner with UCLA’s premier student-run math competition to support free STEM access and connect with top pre-college talent. Download our 2026–27 prospectus or contact our team.
            </p>
            <div className="flex flex-wrap gap-3">
              <a href="/sponsorships" className="btn-filled">
                Sponsorship Packet
              </a>
              <a
                href="mailto:info@lamt.net?subject=LAMT%202027%20Sponsorship%20Inquiry"
                className="btn-outline"
              >
                Contact Us
              </a>
            </div>
            <CopyEmailLine />
          </div>
        </div>
      )}
    </section>
  );
}
