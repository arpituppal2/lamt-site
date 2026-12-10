import type { Metadata } from 'next';

export const metadata: Metadata = {
  title: 'FAQ',
  description: 'Eligibility, teams, format, and registration questions for LAMT.',
  alternates: { canonical: '/faq' },
};

const faqJsonLd = {
  '@context': 'https://schema.org',
  '@type': 'FAQPage',
  mainEntity: [
    {
      '@type': 'Question',
      name: 'When and where is LAMT Gold 2027, and is there an online option?',
      acceptedAnswer: {
        '@type': 'Answer',
        text: 'LAMT Gold 2027 is an in-person mathematics competition held on Saturday, February 27, 2027 on the UCLA campus in Westwood (Los Angeles, CA). There is no online division. Details for LAMT Blue 2027 (middle school division) will be announced on our homepage and mailing list.',
      },
    },
    {
      '@type': 'Question',
      name: 'Who is eligible to compete at LAMT?',
      acceptedAnswer: {
        '@type': 'Answer',
        text: 'LAMT Gold 2027 is open exclusively to high school and middle school students currently enrolled in Grade 12 or below. College and university students are not eligible to compete.',
      },
    },
    {
      '@type': 'Question',
      name: 'How do I register, and what are the deadlines?',
      acceptedAnswer: {
        '@type': 'Answer',
        text: 'Registration runs through ContestDojo. Optional official tournament T-shirts may be pre-ordered online for $10 through January 31, 2027. Coaches, teachers, or parent chaperones must register teams or individual competitors and ensure all participants complete the mandatory UCLA Liability Waiver and Photo Release by Saturday, February 20, 2027 (final ContestDojo roster lock for room assignments, nametags, and lunch orders).',
      },
    },
    {
      '@type': 'Question',
      name: 'Is there a registration fee? Is lunch included?',
      acceptedAnswer: {
        '@type': 'Answer',
        text: 'No — registration for LAMT Gold 2027 is completely free, and complimentary lunch is provided for all registered competitors. Official tournament T-shirts may optionally be pre-ordered online for $10 through January 31, 2027, or purchased on-site for $15 while supplies last.',
      },
    },
    {
      '@type': 'Question',
      name: 'How large can a team be, and is a chaperone required?',
      acceptedAnswer: {
        '@type': 'Answer',
        text: 'Teams may consist of up to 6 students from the same school, math circle, or organization, and individual competitors may also register. Every team and individual competitor must have a reachable adult coach, teacher, or parent chaperone on campus throughout tournament day.',
      },
    },
    {
      '@type': 'Question',
      name: 'What rounds and topics are included in the competition?',
      acceptedAnswer: {
        '@type': 'Answer',
        text: 'LAMT Gold features three 50-minute individual subject rounds (10 questions + 1 tiebreaker each) covering Algebra & Number Theory, Geometry, and Combinatorics, plus a 6-person Team Round and a fast-paced live-scored Guts Round (8 sets of 3 problems plus 1 set of estimation problems).',
      },
    },
  ],
};

export default function Layout({ children }: { children: React.ReactNode }) {
  return (
    <>
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: JSON.stringify(faqJsonLd) }}
      />
      {children}
    </>
  );
}
