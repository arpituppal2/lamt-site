'use client';

import { useEffect, useState, type ReactNode } from 'react';
import Link from 'next/link';
import KaTeXLoader from '../components/KaTeXLoader';

function InlineMath({ math }: { math: string }) {
  const [html, setHtml] = useState<string | null>(null);

  useEffect(() => {
    const tryRender = () => {
      const katex = (window as unknown as {
        katex?: { renderToString: (m: string, opts: { throwOnError: boolean; displayMode: boolean }) => string };
      }).katex;
      if (!katex) return false;

      setHtml(
        katex.renderToString(math, {
          throwOnError: false,
          displayMode: false,
        })
      );
      return true;
    };

    if (!tryRender()) {
      const id = window.setInterval(() => {
        if (tryRender()) window.clearInterval(id);
      }, 50);
      return () => window.clearInterval(id);
    }
  }, [math]);

  if (!html) return <span>{math}</span>;

  return <span dangerouslySetInnerHTML={{ __html: html }} />;
}

function Strong({ children }: { children: ReactNode }) {
  return <strong className="font-bold text-[var(--color-text)]">{children}</strong>;
}

export default function RulesPage() {
  const testFormats: { name: string; desc: ReactNode }[] = [
    {
      name: 'Individual Subject Rounds',
      desc: (
        <>
          Three subject-specific rounds covering <Strong>Algebra &amp; Number Theory</Strong>,{' '}
          <Strong>Geometry</Strong>, and <Strong>Combinatorics</Strong>. Each round consists of{' '}
          <Strong>10 questions</Strong> plus <Strong>1 tiebreaker problem</Strong>, with a{' '}
          <Strong>50-minute</Strong> time limit.
        </>
      ),
    },
    {
      name: 'Team Round',
      desc: (
        <>
          A collaborative team round (up to <Strong>6 students</Strong> per team). Specific mechanics
          and format details are announced immediately prior to the start of the round.
        </>
      ),
    },
    {
      name: 'Guts Round',
      desc: (
        <>
          A fast-paced team relay consisting of <Strong>8 sets of 3 problems</Strong> plus{' '}
          <Strong>1 set of estimation problems</Strong>, delivered sequentially as previous sets are
          submitted for live scoring.
        </>
      ),
    },
    {
      name: 'Scoring & Tiebreakers',
      desc: (
        <>
          All short-answer problems are graded for exact correctness with no partial credit unless
          explicitly stated in the problem statement. Ties on individual rounds are broken using the
          designated tiebreaker problem; overall tournament ties are resolved via designated round
          tiebreakers and tournament director review.
        </>
      ),
    },
  ];

  const prohibitedItems = [
    'Calculators or any electronic/mechanical computational aids (including slide rules and abaci)',
    'Drawing or measurement aids (rulers, compasses, protractors, or personal graph paper)',
    'Reference materials (books, formula sheets, or personal notes)',
    'Communication or wearable electronic devices (cell phones, smartwatches, earbuds, laptops, or tablets). All electronic devices must be powered completely off and stowed inside a closed bag away from the desk for the entire duration of each round; any device found on a competitor’s person during testing is grounds for immediate disqualification regardless of use.',
  ];

  const acceptableExamples = [
    { math: '879' },
    { math: '2^{57} + 1' },
    { math: '\\frac{2}{7}' },
    { math: '\\sqrt{\\pi}' },
    { math: '\\frac{11}{3}' },
    { math: '\\frac{\\sqrt{2}}{2}' },
    { math: '420!' },
    { math: '\\cos(1)' },
    { math: '\\binom{10100000}{4}' },
    { math: '11\\sqrt[11]{\\frac{27}{4}}' },
  ];

  const unacceptableExamples = [
    { unsimplified: '61 \\times 17', acceptable: '1037' },
    { unsimplified: '\\sin\\left(\\frac{\\pi}{7}\\right) - \\sin\\left(\\frac{6\\pi}{7}\\right)', acceptable: '0' },
    { unsimplified: '\\frac{5}{15}', acceptable: '\\frac{1}{3}' },
    { unsimplified: '\\sqrt{3 + 2\\sqrt{2}}', acceptable: '1 + \\sqrt{2}' },
    { unsimplified: '\\frac{14}{18}', acceptable: '\\frac{7}{9}' },
    { unsimplified: '\\sqrt{63}', acceptable: '3\\sqrt{7}' },
    { unsimplified: '\\sin\\left(\\frac{\\pi}{10}\\right)', acceptable: '\\frac{\\sqrt{5} - 1}{4}' },
    { unsimplified: '\\frac{1}{\\sqrt{3}}', acceptable: '\\frac{\\sqrt{3}}{3}' },
  ];

  const commonNotions: { label: string; content: ReactNode }[] = [
    {
      label: 'Diagrams:',
      content: 'Figures accompanying problems are not necessarily drawn to scale.',
    },
    {
      label: 'Polygons & Triangles:',
      content: (
        <>
          In <InlineMath math="\triangle ABC" />, vertices are labeled <InlineMath math="A, B, C" />{' '}
          and opposite side lengths are <InlineMath math="a, b, c" /> respectively. Vertices of a
          named polygon <InlineMath math="A_1A_2\dots A_n" /> appear in cyclic order around its
          perimeter. Unless noted otherwise, all polygons (including triangles) are simple and
          non-degenerate.
        </>
      ),
    },
    {
      label: 'Complex Numbers:',
      content: (
        <>
          <InlineMath math="i" /> denotes <InlineMath math="\sqrt{-1}" />. For{' '}
          <InlineMath math="z = a + bi" /> with <InlineMath math="a, b \in \mathbb{R}" />,{' '}
          <InlineMath math="\operatorname{Re}(z) = a" /> and{' '}
          <InlineMath math="\operatorname{Im}(z) = b" />.
        </>
      ),
    },
    {
      label: 'Logarithms:',
      content: (
        <>
          <InlineMath math="\log x" /> without a subscript denotes the natural logarithm (base{' '}
          <InlineMath math="e" />), also written <InlineMath math="\ln x" />. Other bases are
          indicated explicitly with a subscript (e.g., <InlineMath math="\log_{10} 2" />).
        </>
      ),
    },
    {
      label: 'Primes & Divisors:',
      content: (
        <>
          <em>Prime</em> refers strictly to positive prime integers (<InlineMath math="2, 3, 5, \dots" />);{' '}
          <InlineMath math="1" /> is not prime. <em>Divisors</em> and <em>factors</em> of a
          positive integer refer to positive divisors only. <em>Proper divisors</em> of{' '}
          <InlineMath math="n" /> are positive divisors strictly less than <InlineMath math="n" />.
        </>
      ),
    },
    {
      label: 'Lattice Points:',
      content: (
        <>
          A <em>lattice point</em> is a point in <InlineMath math="\mathbb{R}^n" /> all of whose
          coordinates are integers.
        </>
      ),
    },
    {
      label: 'Base-10 Digit Notation:',
      content: (
        <>
          An overline denotes base-10 concatenation rather than multiplication (e.g.,{' '}
          <InlineMath math="\overline{31AB}" /> denotes the four-digit integer{' '}
          <InlineMath math="3000 + 100 + 10A + B" />, not{' '}
          <InlineMath math="3 \cdot 1 \cdot A \cdot B" />).
        </>
      ),
    },
    {
      label: 'Combinations:',
      content: (
        <>
          <InlineMath math="\binom{n}{k}" /> denotes the binomial coefficient{' '}
          <InlineMath math="\frac{n!}{k!(n-k)!}" />, the number of ways to choose{' '}
          <InlineMath math="k" /> objects from <InlineMath math="n" /> objects.
        </>
      ),
    },
    {
      label: 'Trigonometry & Inverse Functions:',
      content: (
        <>
          All angles are measured in radians unless degrees (<InlineMath math="^\circ" />) are
          explicitly indicated. Principal value ranges apply to inverse trigonometric functions:{' '}
          <InlineMath math="-\frac{\pi}{2} \le \arcsin x, \sin^{-1} x \le \frac{\pi}{2}" />,{' '}
          <InlineMath math="0 \le \arccos x, \cos^{-1} x \le \pi" />, and{' '}
          <InlineMath math="-\frac{\pi}{2} < \arctan x, \tan^{-1} x < \frac{\pi}{2}" />.
        </>
      ),
    },
    {
      label: 'Floor, Ceiling & Fractional Part:',
      content: (
        <>
          <InlineMath math="\lfloor x \rfloor" /> denotes the greatest integer{' '}
          <InlineMath math="\le x" />; <InlineMath math="\lceil x \rceil" /> denotes the least integer{' '}
          <InlineMath math="\ge x" />; and <InlineMath math="\{x\} = x - \lfloor x \rfloor" />{' '}
          denotes the fractional part of <InlineMath math="x" /> (so{' '}
          <InlineMath math="0 \le \{x\} < 1" />).
        </>
      ),
    },
    {
      label: 'Intervals & Extrema:',
      content: (
        <>
          Parentheses denote open endpoints and square brackets denote closed endpoints (e.g.,{' '}
          <InlineMath math="(2, 3] = \{x \in \mathbb{R} : 2 < x \le 3\}" />).{' '}
          <InlineMath math="\max S" /> and <InlineMath math="\min S" /> denote the largest and
          smallest elements of a finite set <InlineMath math="S" />.
        </>
      ),
    },
  ];

  return (
    <div className="page-shell">
      <KaTeXLoader />

      <header className="page-hero">
        <h1 className="page-title hero-animate-words">
          <span className="word">Rules</span>
        </h1>
      </header>

      <section className="section-row reveal">
        <h2 className="section-title">Test Format &amp; Structure</h2>
        <div className="grid gap-6">
          {testFormats.map(({ name, desc }) => (
            <div
              key={name}
              className="border-t-2 border-[var(--color-border)] pt-5 first:border-t-0 first:pt-0"
            >
              <h3 className="font-extrabold text-[var(--color-text)]">{name}</h3>
              <p className="section-copy mt-2">{desc}</p>
            </div>
          ))}
        </div>
      </section>

      <section className="section-row reveal">
        <h2 className="section-title">Student Code of Conduct &amp; Honor Code</h2>
        <div className="grid gap-8">
          <div>
            <h3 className="font-extrabold text-[var(--color-text)]">
              General Conduct &amp; Academic Integrity
            </h3>
            <p className="section-copy mt-2 mb-5">
              By registering for and competing in any LAMT event, every participant agrees to uphold
              these standards. Violations may result in immediate disqualification of the individual
              or team and prohibition from future LAMT events.
            </p>
            <ul className="dash-list">
              <li>
                <div>
                  <Strong>Independent &amp; Team Boundaries:</Strong> During individual rounds,
                  competitors must work entirely independently and may not communicate with any other
                  person. During team rounds, competitors may communicate exclusively with their own
                  registered teammates.
                </div>
              </li>
              <li>
                <div>
                  <Strong>No External Assistance:</Strong> Accessing the internet, artificial
                  intelligence tools, outside reference materials, or assistance from coaches,
                  chaperones, or spectators during a testing round is strictly prohibited.
                </div>
              </li>
              <li>
                <div>
                  <Strong>Exam Confidentiality:</Strong> Any competitor with prior knowledge of an
                  exam problem or solution must report it immediately to a tournament director and
                  may not sit for that round. Competitors may not discuss, reproduce, or post exam
                  problems online until the official public release date announced by LAMT.
                </div>
              </li>
              <li>
                <div>
                  <Strong>Post-Event Auditing:</Strong> LAMT reserves the right to review answer
                  sheets, scratch work, and submission patterns after the competition. Unexplained
                  similarities between submissions may result in disqualification.
                </div>
              </li>
            </ul>
          </div>

          <div className="border-t-2 border-[var(--color-border)] pt-6">
            <h3 className="mb-4 font-extrabold text-[var(--color-text)]">
              Permitted &amp; Prohibited Materials
            </h3>
            <ul className="dash-list">
              <li>
                <div>
                  <Strong>Permitted Materials:</Strong> Pencils, erasers, sharpeners, and blank
                  scratch paper (provided on-site). Non-native English speakers may bring an
                  unmodified, non-electronic print translation dictionary subject to proctor
                  inspection prior to testing.
                </div>
              </li>
              <li>
                <div>
                  <Strong>Prohibited Materials:</Strong> The following items may{' '}
                  <Strong>not</Strong> be used during any testing round:
                  <ul className="mt-3 list-disc space-y-2 pl-5 text-[var(--color-text-secondary)]">
                    {prohibitedItems.map((item) => (
                      <li key={item}>{item}</li>
                    ))}
                  </ul>
                </div>
              </li>
            </ul>
          </div>

          <div className="border-t-2 border-[var(--color-border)] pt-6">
            <h3 className="mb-4 font-extrabold text-[var(--color-text)]">
              Testing Room &amp; Campus Conduct
            </h3>
            <ul className="dash-list">
              <li>
                <div>
                  <Strong>Proctor Authority &amp; Room Movement:</Strong> Competitors must follow all
                  instructions from proctors and tournament staff. Leaving a testing room during a
                  round requires explicit proctor permission; leaving without authorization voids
                  that round’s submission.
                </div>
              </li>
              <li>
                <div>
                  <Strong>Chaperone Requirement:</Strong> Every team and individual competitor must
                  have a reachable adult chaperone (coach, teacher, or parent) on campus throughout
                  tournament day.
                </div>
              </li>
              <li>
                <div>
                  <Strong>Respect &amp; Campus Stewardship:</Strong> Harassment, discrimination,
                  bullying, or disruptive behavior (including loud talking, throwing objects, or
                  encroaching on another team’s workspace) will not be tolerated. Competitors must
                  keep campus lecture halls and courtyards clean and adhere to all university safety
                  and facility policies.
                </div>
              </li>
            </ul>
          </div>
        </div>
      </section>

      <section className="section-row reveal">
        <h2 className="section-title">Acceptable Answers &amp; Formatting Standards</h2>
        <div>
          <p className="section-copy mb-8">
            Answers must be written clearly in standard, unambiguous mathematical notation. Unless a
            problem explicitly specifies otherwise,{' '}
            <Strong>all answers must be exact and completely simplified</Strong>. Graders apply a
            reasonably lenient interpretation of simplification, and all decisions of the LAMT
            coordinators are final.
          </p>

          <div className="grid gap-10">
            <div>
              <h3 className="mb-4 font-extrabold text-[var(--color-text)]">
                General Simplification Guidelines
              </h3>
              <ul className="dash-list">
                <li>
                  <div>
                    <Strong>Evaluate Reasonable Arithmetic:</Strong> Carry out arithmetic that takes
                    negligible time to compute (e.g., write{' '}
                    <InlineMath math="\frac{5}{6}" /> rather than{' '}
                    <InlineMath math="\frac{1}{2} + \frac{1}{3}" />). Unreasonable
                    calculations—such as large powers (e.g., <InlineMath math="2^{57}" />), large
                    factorials (e.g., <InlineMath math="420!" />), large binomial coefficients, or
                    trigonometric expressions not expressible in radicals—may be left unevaluated.
                  </div>
                </li>
                <li>
                  <div>
                    <Strong>Fractions &amp; Decimals:</Strong> Write rational numbers in lowest
                    terms with positive denominators. Exact terminating decimals are acceptable
                    unless a fraction is specified.
                  </div>
                </li>
                <li>
                  <div>
                    <Strong>Radicals &amp; Rationalized Denominators:</Strong> Extract all
                    perfect-square (or <InlineMath math="n" />
                    -th power) factors from radicals (e.g., write{' '}
                    <InlineMath math="3\sqrt{7}" /> instead of <InlineMath math="\sqrt{63}" />) and
                    rationalize all denominators (e.g., write{' '}
                    <InlineMath math="\frac{\sqrt{2}}{2}" /> instead of{' '}
                    <InlineMath math="\frac{1}{\sqrt{2}}" />).
                  </div>
                </li>
                <li>
                  <div>
                    <Strong>No Repeated Sums or Products:</Strong> Condense repeated sums into
                    products and repeated products into exponents.
                  </div>
                </li>
              </ul>
            </div>

            <div>
              <h3 className="mb-4 font-extrabold text-[var(--color-text)]">
                Examples of Acceptable Answers
              </h3>
              <div className="overflow-x-auto">
                <table className="lamt-table !table w-full">
                  <tbody>
                    {Array.from({ length: Math.ceil(acceptableExamples.length / 2) }).map(
                      (_, rowIndex) => (
                        <tr key={rowIndex}>
                          <td className="w-1/2 !text-center text-lg text-[var(--color-text)]">
                            <InlineMath math={acceptableExamples[rowIndex * 2].math} />
                          </td>
                          <td className="w-1/2 !text-center text-lg text-[var(--color-text)]">
                            {acceptableExamples[rowIndex * 2 + 1] && (
                              <InlineMath math={acceptableExamples[rowIndex * 2 + 1].math} />
                            )}
                          </td>
                        </tr>
                      )
                    )}
                  </tbody>
                </table>
              </div>
            </div>

            <div>
              <h3 className="mb-4 font-extrabold text-[var(--color-text)]">
                Examples of Unacceptable vs. Simplified Answers
              </h3>
              <div className="overflow-x-auto">
                <table className="lamt-table !table w-full">
                  <thead>
                    <tr>
                      <th className="w-1/2 !text-center">Unacceptable</th>
                      <th className="w-1/2 !text-center">Simplified</th>
                    </tr>
                  </thead>
                  <tbody>
                    {unacceptableExamples.map((item) => (
                      <tr key={item.unsimplified}>
                        <td className="w-1/2 !text-center text-[var(--color-text-secondary)] line-through">
                          <InlineMath math={item.unsimplified} />
                        </td>
                        <td className="w-1/2 !text-center text-lg text-[var(--color-text)]">
                          <InlineMath math={item.acceptable} />
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        </div>
      </section>

      <section className="section-row reveal">
        <h2 className="section-title">Common Mathematical Notions</h2>
        <div>
          <p className="section-copy mb-6">
            Unless stated otherwise in a problem statement, the following standard definitions and
            conventions apply across all rounds:
          </p>
          <ol className="grid gap-4">
            {commonNotions.map(({ label, content }, index) => (
              <li
                key={label}
                className="grid grid-cols-[1.75rem_1fr] gap-2 leading-[1.7] text-[var(--color-text-secondary)]"
              >
                <span className="font-extrabold tabular-nums text-[var(--ucla-blue)] dark:text-[var(--ucla-gold)]">
                  {index + 1}.
                </span>
                <div>
                  <Strong>{label}</Strong> {content}
                </div>
              </li>
            ))}
          </ol>
          <p className="mt-6 border-t border-[var(--color-divider)] pt-4 text-sm text-[var(--color-text-secondary)]">
            For tournament-day schedule updates, room assignments, and live help desk access, install the{' '}
            <Link className="subtle-link" href="/live">
              LAMT Live App
            </Link>
            .
          </p>
        </div>
      </section>
    </div>
  );
}
