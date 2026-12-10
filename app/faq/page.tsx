'use client';

import Link from 'next/link';
import type { ReactNode } from 'react';

function Strong({ children }: { children: ReactNode }) {
  return <strong className="font-bold text-[var(--color-text)]">{children}</strong>;
}

const faqs: { q: string; a: ReactNode }[] = [
  {
    q: 'When and where is the next tournament?',
    a: (
      <p>
        <Strong>LAMT Gold 2027</Strong> (open to high school students and advanced middle schoolers)
        will take place <Strong>in person</Strong> on <Strong>Saturday, February 27, 2027</Strong>, on
        the <Strong>UCLA campus in Westwood (Los Angeles, CA)</Strong> (there is no online
        division). Details for <Strong>LAMT Blue 2027</Strong> (our middle school division) will be
        announced on our homepage and mailing list.
      </p>
    ),
  },
  {
    q: 'How do I register, and what are the deadlines?',
    a: (
      <p>
        Registration runs through <Strong>ContestDojo</Strong> and is now open. Coaches, teachers,
        or parent chaperones must create an organization account, register their teams or individual
        competitors, and ensure all participants complete the mandatory UCLA Liability Waiver &amp;
        Photo Release by <Strong>Saturday, February 20, 2027</Strong> (our final roster lock for
        room assignments, nametags, and lunch orders). For step-by-step instructions, consult our{' '}
        <a
          className="subtle-link"
          href="https://drive.google.com/file/d/1lb2FEwj2jX_bonqElGbYXsoDJIMs8M6g/view?usp=sharing"
          target="_blank"
          rel="noreferrer"
        >
          ContestDojo Registration Guide
        </a>{' '}
        or contact{' '}
        <a className="subtle-link" href="mailto:info@lamt.net">
          info@lamt.net
        </a>
        .
      </p>
    ),
  },
  {
    q: 'Who is eligible to compete at LAMT?',
    a: (
      <p>
        LAMT Gold 2027 is open exclusively to high school and middle school students currently
        enrolled in <Strong>Grade 12 or below</Strong> (college and university students are not
        eligible). While designed primarily for high school competitors, advanced middle school
        students are welcome and encouraged to participate.
      </p>
    ),
  },
  {
    q: 'Is there a registration fee? Is lunch included?',
    a: (
      <p>
        No—registration for LAMT Gold 2027 is <Strong>completely free</Strong>, and{' '}
        <Strong>complimentary lunch</Strong> is provided for all registered competitors. Official
        tournament T-shirts may optionally be pre-ordered online for <Strong>$10</Strong> through{' '}
        <Strong>January 31, 2027</Strong>, or purchased on-site for <Strong>$15</Strong> while
        supplies last. Participants are responsible for their own travel and accommodations.
      </p>
    ),
  },
  {
    q: 'How large can a team be, and do teammates have to attend the same school?',
    a: (
      <p>
        Teams may consist of <Strong>up to 6 students</Strong>. Students from the same school, math
        circle, or organization should register together under one organization. If scheduling and
        capacity permit, individual competitors who wish to be grouped onto a composite team may
        request placement on a case-by-case basis.
      </p>
    ),
  },
  {
    q: 'Can I compete as an individual?',
    a: (
      <p>
        Yes. Students without a full team may register as individual competitors under an adult
        chaperone (such as a parent or teacher). Individual competitors sit for all individual
        rounds and may either compete independently or request composite team placement for the team
        rounds subject to availability.
      </p>
    ),
  },
  {
    q: 'Can a school or organization send more than one team?',
    a: (
      <p>
        Yes. There is no cap on the number of teams a school, math circle, or organization may
        register. Every team and individual competitor must have a reachable adult chaperone (coach,
        teacher, or parent) on campus throughout tournament day.
      </p>
    ),
  },
  {
    q: 'What rounds and topics are included in the competition?',
    a: (
      <div>
        <p>LAMT Gold features:</p>
        <ul className="dash-list mt-3">
          <li>
            <div>
              <Strong>Three Individual Subject Rounds</Strong> (50 minutes each, 10 questions + 1
              tiebreaker): <Strong>Algebra &amp; Number Theory</Strong>, <Strong>Geometry</Strong>,
              and <Strong>Combinatorics</Strong>.
            </div>
          </li>
          <li>
            <div>
              <Strong>Team Round:</Strong> A 6-person collaborative round whose specific format and
              mechanics are revealed immediately prior to the round.
            </div>
          </li>
          <li>
            <div>
              <Strong>Guts Round:</Strong> A fast-paced, live-scored team relay consisting of{' '}
              <Strong>8 sets of 3 problems</Strong> plus <Strong>1 set of estimation problems</Strong>
              , delivered sequentially.
            </div>
          </li>
        </ul>
      </div>
    ),
  },
  {
    q: 'What materials are permitted or prohibited during testing?',
    a: (
      <p>
        Only pencils, erasers, sharpeners, and LAMT-provided scratch paper are permitted (plus an
        unmodified print translation dictionary for non-native English speakers, subject to proctor
        inspection).{' '}
        <Strong>
          Calculators, slide rules, rulers, compasses, protractors, personal graph paper, notes, and
          all electronic or wearable devices
        </Strong>{' '}
        (phones, smartwatches, earbuds, laptops) are strictly prohibited. See the{' '}
        <Link className="subtle-link" href="/rules">
          Rules
        </Link>{' '}
        page for complete policies.
      </p>
    ),
  },
  {
    q: 'What if a student has dietary restrictions or requires special accommodations?',
    a: (
      <p>
        Coaches and chaperones must list all food allergies, dietary requirements (such as
        vegetarian, vegan, nut-free, or gluten-free), and medical conditions in the ContestDojo
        student registration fields by <Strong>February 20, 2027</Strong>, so our team can
        coordinate catering and campus support. For specific accessibility accommodations, please
        also email{' '}
        <a className="subtle-link" href="mailto:info@lamt.net">
          info@lamt.net
        </a>
        .
      </p>
    ),
  },
  {
    q: 'Where can I ask additional questions or get tournament-day updates?',
    a: (
      <p>
        All official announcements, schedules, and room assignments are sent via email to registered
        coaches and chaperones and published on the{' '}
        <Link className="subtle-link" href="/live">
          LAMT Live App
        </Link>
        . You may also join our optional community Discord server for live Q&amp;A with tournament
        directors, or email us anytime at{' '}
        <a className="subtle-link" href="mailto:info@lamt.net">
          info@lamt.net
        </a>
        .
      </p>
    ),
  },
];

export default function FAQPage() {
  return (
    <div className="page-shell">
      <header className="page-hero">
        <h1 className="page-title hero-animate-words">
          <span className="word">FAQ</span>
        </h1>
      </header>

      <section className="section-row reveal">
        <h2 className="section-title">Answers</h2>
        <div className="stagger-parent grid gap-0 border-t-2 border-[var(--color-border)]">
          {faqs.map(({ q, a }) => (
            <div
              key={q}
              className="grid gap-3 border-b-2 border-[var(--color-border)] py-6 lg:grid-cols-[minmax(16rem,34%)_1fr] lg:gap-8"
            >
              <h3 className="font-extrabold text-[var(--color-text)]">{q}</h3>
              <div className="section-copy">{a}</div>
            </div>
          ))}
        </div>
      </section>

      <section className="section-row reveal">
        <h2 className="section-title">Contact</h2>
        <div className="stagger-parent">
          <p className="section-copy mb-6">Have a question not answered here?</p>
          <a href="mailto:info@lamt.net" className="btn-outline btn-ripple">
            Email Us
          </a>
        </div>
      </section>
    </div>
  );
}
