export default function AboutPage() {
  const staffGroups = [
    {
      title: 'Tournament Directors (Admin)',
      people: ['Kenneth Ren', 'Muztaba Syed', 'Arpit Uppal', 'Brooks Wang', 'Thomas Wu', 'Vicky Zhang'],
    },
    {
      title: 'Tournament Development',
      people: ['Patrick Bian', 'Kenneth Ren', 'Muztaba Syed', 'Arpit Uppal', 'Brooks Wang', 'Vicky Zhang'],
    },
    {
      title: 'Problem Writing',
      people: [
        'Arahat Chikkatur',
        'Kyle Hess',
        'Ricky Hu',
        'Bhargava Kanakapura',
        'Jian Kweon',
        'Andrew Li',
        'Aliya Ling',
        'Anthony Mui',
        'Kenneth Ren',
        'Gautham Subramanian',
        'Muztaba Syed',
        'Albert Tran',
        'Arpit Uppal',
        'Brooks Wang',
        'Thomas Wu',
        'Vicky Zhang',
      ],
    },
    {
      title: 'Website & Tech',
      people: ['Aryan Dalal', 'Nish Tharakan', 'Arpit Uppal'],
    },
    {
      title: 'Design & Outreach',
      people: ['Patrick Bian', 'Eva Chung-Yoon', 'Betty Chang', 'Arpit Uppal', 'Vicky Zhang'],
    },
    {
      title: 'Advising & Intercollegiate Network',
      people: [
        'Richard Chen (SCMC)',
        'Aedan Hui (BMT)',
        'Vivian Loh (CMM)',
        'Oliver Ni (BMT, ICMT)',
        'Arpit Ranasaria (ICMT, SMT)',
        'Taman Truong (ICMT, SCMC)',
        'Nathan Wong (BMT)',
        'Grace Yang (BrUMO)',
        'Yibo Zhang (SCMC)',
      ],
    },
  ];

  return (
    <div className="page-shell">
      <header className="page-hero">
        <h1 className="page-title hero-animate-words">
          <span className="word">About</span>{' '}
          <span className="word">Us</span>
        </h1>
      </header>

      <section className="section-row reveal">
        <h2 className="section-title">Our Mission</h2>
        <div className="stagger-parent grid gap-5">
          <p className="section-copy">
            Hosted by student leaders at the University of California, Los Angeles (UCLA), the Los Angeles Math Tournament (LAMT) organizes premier, large-scale mathematical competitions for middle and high school students.
          </p>
          <p className="section-copy">
            We strive to cultivate deep mathematical exploration and problem-solving maturity by introducing concepts beyond standard pre-college curricula to students with strong mathematical curiosity and aptitude.
          </p>
          <p className="section-copy">
            Every LAMT competition balances high-stakes individual problem-solving with collaborative team rounds designed around creative discovery and mathematical communication.
          </p>
        </div>
      </section>

      <section className="section-row reveal">
        <h2 className="section-title">Leadership &amp; Committees</h2>
        <div className="stagger-parent grid gap-8">
          {staffGroups.map((group) => (
            <div key={group.title} className="border-t-2 border-[var(--color-border)] pt-5 first:border-t-0 first:pt-0">
              <h3 className="mb-3 font-extrabold text-[var(--color-text)]">{group.title}</h3>
              <p className="section-copy">{group.people.join(', ')}</p>
            </div>
          ))}
          <p className="border-t-2 border-[var(--color-border)] pt-5 text-sm text-[var(--color-text-muted)]">
            Supported by over 200 UCLA undergraduate proctors, graders, and event operations volunteers.
          </p>
        </div>
      </section>

      <section className="section-row reveal">
        <h2 className="section-title">UC Disclaimer</h2>
        <p className="section-copy">
          We are a student group acting independently of the University of California; we take full responsibility for our organization and this website.
        </p>
      </section>

      <section className="section-row reveal">
        <h2 className="section-title">Privacy Policy</h2>
        <div className="stagger-parent grid gap-5">
          <p className="section-copy">
            <strong>Last updated: December 2026.</strong> This policy describes how the Los Angeles Math Tournament (LAMT) Group collects, uses, and protects your information.
          </p>

          <h3 className="mt-3 font-extrabold text-[var(--color-text)]">Information We Collect</h3>
          <ul className="section-copy ml-6 list-disc space-y-2">
            <li><strong>Email address</strong> — when you subscribe to our mailing list on the homepage or via the pop-up prompt.</li>
            <li><strong>Name, email, and message</strong> — when you submit the contact form or join the live help desk on tournament day.</li>
            <li><strong>Contest registration data</strong> — collected via our third-party registration platform (ContestDojo) and accessed by authorized tournament directors solely for roster management, catering accommodations, waiver compliance, and competition scoring.</li>
          </ul>

          <h3 className="mt-3 font-extrabold text-[var(--color-text)]">How We Use Your Information</h3>
          <ul className="section-copy ml-6 list-disc space-y-2">
            <li>Email addresses are used solely to send tournament announcements and updates.</li>
            <li>Contact form and live chat messages are used to respond to your questions and provide tournament-day support.</li>
            <li>We never sell, rent, or share your email address with third parties for marketing purposes.</li>
          </ul>

          <h3 className="mt-3 font-extrabold text-[var(--color-text)]">Data Storage &amp; Security</h3>
          <p className="section-copy">
            Direct website inquiries and support logs are stored in a secure PostgreSQL database hosted on Railway, encrypted in transit via TLS. Access to all operational and registration records is restricted to authorized LAMT tournament directors via authenticated admin accounts. LAMT does not directly store credit card numbers, Social Security numbers, or sensitive financial records.
          </p>

          <h3 className="mt-3 font-extrabold text-[var(--color-text)]">Data Retention &amp; Your Rights</h3>
          <ul className="section-copy ml-6 list-disc space-y-2">
            <li><strong>Unsubscribe</strong> — You can unsubscribe at any time by emailing us.</li>
            <li><strong>Request deletion</strong> — You may request that we delete your email address, messages, or live chat history at any time.</li>
            <li><strong>Access</strong> — You may request a copy of the personal data we hold about you.</li>
          </ul>
          <p className="section-copy">
            To exercise any of these rights, contact us at <a className="subtle-link" href="mailto:info@lamt.net">info@lamt.net</a>.
          </p>

          <h3 className="mt-3 font-extrabold text-[var(--color-text)]">Children&rsquo;s Privacy</h3>
          <p className="section-copy">
            LAMT serves middle and high school students. Parental consent is obtained through our registration platform (ContestDojo) for contest participation. Email subscriptions are voluntary and may be unsubscribed at any time. We encourage parents or guardians to review this policy with their students.
          </p>

          <h3 className="mt-3 font-extrabold text-[var(--color-text)]">Changes to This Policy</h3>
          <p className="section-copy">
            We may update this policy as our practices evolve. The &ldquo;Last updated&rdquo; date above will always reflect the most recent revision. If we make material changes, we will notify subscribers via email.
          </p>

          <h3 className="mt-3 font-extrabold text-[var(--color-text)]">Contact</h3>
          <p className="section-copy">
            Questions about this privacy policy? Email us at <a className="subtle-link" href="mailto:info@lamt.net">info@lamt.net</a>.
          </p>
        </div>
      </section>
    </div>
  );
}
