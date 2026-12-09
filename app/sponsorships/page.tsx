import CopyEmailLine from '../components/CopyEmailLine';
import SponsorsSection from '../components/SponsorsSection';
import { getSponsorsByTier } from '../lib/sponsors';

export default function SponsorshipsPage() {
  const sponsorsByTier = getSponsorsByTier();

  return (
    <div>
      <div className="page-shell">
        <header className="page-hero">
          <h1 className="page-title hero-animate-words">
            <span className="word">Sponsor</span>{' '}
            <span className="word">LAMT</span>
          </h1>
          <p className="page-summary mt-5">
            Partner with UCLA’s premier student-run mathematics competition to engage high-achieving
            middle and high school problem-solvers across Southern California.
          </p>
        </header>

        <section className="section-row reveal">
          <h2 className="section-title">2026–27 Sponsorship Packet</h2>
          <div>
            <p className="section-copy">
              Download our complete 2026–27 partnership prospectus, including projected attendance,
              demographic reach, sponsorship tiers, and custom branding deliverables.
            </p>
            <div className="mt-6 flex flex-wrap gap-4">
              <a
                href="/sponsors/LAMT_Sponsorship_26_27.pdf"
                target="_blank"
                rel="noreferrer"
                className="btn-filled"
              >
                Download Sponsorship Packet (PDF)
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
        </section>

        <section className="section-row reveal">
          <h2 className="section-title">Why Partner with LAMT?</h2>
          <div className="stagger-parent grid gap-5">
            <p className="section-copy">
              Hosted on the UCLA campus, the Los Angeles Math Tournament (LAMT) connects
              quantitative firms, technology companies, and educational brands directly with top
              pre-college mathematical talent across Southern California. Corporate sponsorship keeps
              registration completely free for all students, expanding access across diverse school
              districts while sustaining rigorous, innovative problem-solving.
            </p>
            <p className="section-copy">
              Partners receive high-visibility placement across our website, ContestDojo
              registration portal, official tournament T-shirts, printed exam booklets, live awards
              ceremonies, and direct recruiting or product-showcase touchpoints with students,
              parents, and faculty advisors.
            </p>
          </div>
        </section>

        <section className="section-row reveal">
          <h2 className="section-title">Become a Partner</h2>
          <p className="section-copy">
            Interested in sponsoring LAMT 2027, co-hosting a recruiting session, or designing a
            custom partnership package? Contact our sponsorship team directly at{' '}
            <a className="subtle-link" href="mailto:info@lamt.net">
              info@lamt.net
            </a>
            .
          </p>
        </section>
      </div>

      <SponsorsSection sponsorsByTier={sponsorsByTier} showPacketCta={false} />
    </div>
  );
}
