import Image from 'next/image';
import Link from 'next/link';

export default function NotFound() {
  return (
    <section className="relative flex min-h-screen flex-col items-start justify-center overflow-hidden bg-[var(--ucla-blue)] px-5 py-16 text-left transition-colors duration-300 dark:bg-[#000000] sm:px-8 md:px-16">
      <div
        aria-hidden
        className="pointer-events-none absolute inset-0 opacity-[0.07]"
        style={{
          backgroundImage: 'radial-gradient(circle, var(--ucla-gold) 1px, transparent 1px)',
          backgroundSize: '40px 40px',
        }}
      />
      <div className="pointer-events-none absolute right-[-4%] bottom-[-4%] w-[clamp(240px,42vw,400px)] select-none opacity-20 lg:inset-0 lg:flex lg:w-auto lg:items-center lg:justify-end lg:pr-[2%] lg:opacity-40">
        <Image
          src="/LAMTBear.png"
          alt=""
          width={700}
          height={700}
          className="h-auto w-full object-contain lg:max-h-full lg:w-[clamp(320px,46vw,680px)] lg:max-w-[92vw]"
          priority
        />
      </div>

      <div className="relative z-10 w-full max-w-2xl">
        <div className="border-l-4 border-[var(--ucla-gold)] pl-4">
          <p className="text-7xl font-extrabold leading-none tracking-tight tabular-nums text-white sm:text-8xl">
            404
          </p>
        </div>

        <h1 className="mt-6 text-3xl font-extrabold leading-tight tracking-tight text-white sm:text-4xl">
          No solution exists at this URL.
        </h1>
        <div className="mt-4 h-[4px] w-12 bg-[var(--ucla-gold)]" />

        <p className="mt-5 max-w-xl text-base leading-relaxed text-white/90 sm:text-lg">
          We checked every lecture hall on campus by proof of exhaustion, and this page is not in
          the packet. You may have a typo in the address or followed an outdated bookmark.
        </p>

        <div className="mt-7 flex flex-wrap gap-3">
          <Link href="/" className="btn-gold">
            Return to Homepage
          </Link>
          <Link
            href="/live"
            className="inline-flex min-h-[3.25rem] items-center justify-center border-2 border-white/75 px-6 py-3.5 text-base font-extrabold text-white transition-colors hover:border-[var(--ucla-gold)] hover:bg-[var(--ucla-gold)] hover:text-[var(--ucla-blue-deep)]"
          >
            Open LAMT Live
          </Link>
        </div>
      </div>
    </section>
  );
}
