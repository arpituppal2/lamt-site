'use client';

import { useEffect, useState } from 'react';
import Image from 'next/image';
import Link from 'next/link';
import { api } from '../lib/api';
import { useInstallPlatform } from '../lib/pwa';
import {
  formatCompetitionDate,
  getOpenRegistrations,
  getVisibleCompetitions,
  isValidRegisterUrl,
  normalizeEventTimestamp,
  parseSiteSettings,
  type Competition,
  type SiteMode,
} from '../lib/settings';

function getCountdownParts(targetDate: string, now: number) {
  const normalized = normalizeEventTimestamp(targetDate);
  if (!normalized) return null;
  const target = new Date(normalized).getTime();
  if (Number.isNaN(target)) return null;
  const diff = target - now;
  if (diff <= 0) {
    const tDate = new Date(target);
    const nDate = new Date(now);
    const sameDay =
      tDate.getFullYear() === nDate.getFullYear() &&
      tDate.getMonth() === nDate.getMonth() &&
      tDate.getDate() === nDate.getDate();
    return { passed: true, sameDay, days: 0, hours: 0, minutes: 0, seconds: 0 };
  }
  return {
    passed: false,
    sameDay: false,
    days: Math.floor(diff / (1000 * 60 * 60 * 24)),
    hours: Math.floor((diff % (1000 * 60 * 60 * 24)) / (1000 * 60 * 60)),
    minutes: Math.floor((diff % (1000 * 60 * 60)) / (1000 * 60)),
    seconds: Math.floor((diff % (1000 * 60)) / 1000),
  };
}

export default function HomeClient() {
  const [competitions, setCompetitions] = useState<Competition[]>([]);
  const [siteMode, setSiteMode] = useState<SiteMode>('offseason');
  const [targetTimestampOverride, setTargetTimestampOverride] = useState('');
  const [serverOffsetMs, setServerOffsetMs] = useState(0);
  // null until client mount so static export does not bake build-time clock.
  const [now, setNow] = useState<number | null>(null);
  const { showAppPrompt, triggerInstall } = useInstallPlatform();

  useEffect(() => {
    let mounted = true;
    const loadSettings = () => {
      Promise.all([api.getSettings(), api.getLiveState().catch(() => null)])
        .then(([{ settings }, liveState]) => {
          if (!mounted) return;
          const parsed = parseSiteSettings(settings);
          setSiteMode(parsed.siteMode);
          setCompetitions(parsed.competitions);
          setTargetTimestampOverride(liveState?.siteConfig?.targetTimestamp?.trim() || '');
          const parsedServer = liveState?.serverTime ? Date.parse(liveState.serverTime) : Number.NaN;
          if (Number.isFinite(parsedServer)) {
            setServerOffsetMs(parsedServer - Date.now());
          }
        })
        .catch(() => {});
    };

    loadSettings();
    window.addEventListener('lamt:settings-updated', loadSettings);
    return () => {
      mounted = false;
      window.removeEventListener('lamt:settings-updated', loadSettings);
    };
  }, []);

  useEffect(() => {
    const raf = window.requestAnimationFrame(() => setNow(Date.now()));
    const id = window.setInterval(() => setNow(Date.now()), 1000);
    return () => {
      window.cancelAnimationFrame(raf);
      window.clearInterval(id);
    };
  }, []);

  const visibleComps = siteMode === 'offseason' ? [] : getVisibleCompetitions(competitions);
  const openRegs = siteMode === 'offseason' ? [] : getOpenRegistrations(visibleComps);
  const showDynamicCards = siteMode !== 'offseason' && visibleComps.length > 0;
  const singleOpenComp = openRegs.length === 1 ? openRegs[0] : null;

  const gridCols =
    visibleComps.length === 1
      ? 'max-w-xl grid-cols-1'
      : visibleComps.length === 2
        ? 'max-w-3xl grid-cols-1 sm:grid-cols-2'
        : 'max-w-5xl grid-cols-1 sm:grid-cols-2 lg:grid-cols-3';

  const outlineButtonClass =
    'inline-flex w-full sm:w-auto items-center justify-center min-h-[3.25rem] border-2 border-white/75 px-6 py-3.5 text-base font-extrabold text-white transition-colors hover:border-[var(--ucla-gold)] hover:bg-[var(--ucla-gold)] hover:text-[var(--ucla-blue-deep)]';
  const goldButtonClass = 'btn-gold w-full sm:w-auto text-center';

  const renderAppPromptCta = (variant: 'gold' | 'outline') => {
    if (!showAppPrompt) return null;
    const cls = variant === 'gold' ? goldButtonClass : outlineButtonClass;
    return (
      <button type="button" onClick={() => void triggerInstall()} className={cls}>
        Get LAMT Live App
      </button>
    );
  };

  return (
    <section className="hero-stage relative flex min-h-[clamp(560px,76vh,780px)] flex-col items-start justify-center overflow-hidden bg-[var(--ucla-blue)] dark:bg-[#000000] px-5 py-16 lg:py-24 text-left transition-colors duration-300 sm:px-8 md:px-16">
      <div
        aria-hidden
        className="hero-grid-lines pointer-events-none absolute inset-0 opacity-[0.07]"
        style={{
          backgroundImage: 'radial-gradient(circle, var(--ucla-gold) 1px, transparent 1px)',
          backgroundSize: '40px 40px',
        }}
      />
      <div className="parallax-slow pointer-events-none select-none absolute right-[-2%] bottom-[-4%] w-[clamp(300px,45vw,620px)] opacity-25 lg:opacity-95">
        <Image
          src="/LAMTBear.png"
          alt=""
          width={700}
          height={700}
          className="hero-bear-img h-auto w-full object-contain"
          priority
        />
      </div>
      <div className="pointer-events-none absolute inset-x-0 bottom-0 h-32 bg-gradient-to-t from-[var(--ucla-blue)] to-transparent dark:from-[#000000]" />

      <div className="hero-copy relative z-10 w-full max-w-5xl py-4 sm:py-6">
        <h1
          className="hero-animate-words hero-run mb-4 text-[clamp(2.35rem,min(7.5vw,12vh),6.5rem)] font-bold leading-[1.05] tracking-tight text-white sm:mb-5"
          style={{ fontFamily: "'Plus Jakarta Sans', sans-serif" }}
        >
          <span className="word">Los Angeles</span>
          <br />
          <span className="word">Math Tournament</span>
        </h1>
        <div className="program-rule rule-run mb-6 h-[4px] w-12 bg-[var(--ucla-gold)] sm:mb-7" />

        {!showDynamicCards ? (
          <>
            <p className="hero-tournaments hero-run mb-3 text-lg sm:text-xl font-extrabold leading-normal text-white" style={{ animationDelay: '945ms' }}>
              <span className="text-[var(--ucla-gold)]">LAMT Gold</span> — High school and below · Coming February 2027
            </p>
            <p className="hero-tournaments hero-run mb-7 text-[clamp(0.95rem,2.4vw,1.25rem)] leading-normal text-white/90" style={{ animationDelay: '1260ms' }}>
              <span className="text-[var(--ucla-gold)]">LAMT Blue</span> — Middle school and below · Coming May 2027
            </p>
          </>
        ) : (
          <>
            <div className={`hero-events-grid mb-4 grid gap-3 ${gridCols}`}>
            {visibleComps.map((comp, idx) => {
              const effectiveDate =
                idx === 0 && visibleComps.length === 1 && targetTimestampOverride
                  ? targetTimestampOverride
                  : comp.date;
              const cd = now === null ? null : getCountdownParts(effectiveDate, now + serverOffsetMs);
              const dateLabel = formatCompetitionDate(effectiveDate);
              const canRegisterHere =
                comp.registerEnabled &&
                isValidRegisterUrl(comp.registerUrl) &&
                (siteMode === 'tournament' || visibleComps.length > 1);

              const outlineButtonClass =
    'inline-flex w-full sm:w-auto items-center justify-center min-h-[3.25rem] border-2 border-white/75 px-6 py-3.5 text-base font-extrabold text-white transition-colors hover:border-[var(--ucla-gold)] hover:bg-[var(--ucla-gold)] hover:text-[var(--ucla-blue-deep)]';
  const goldButtonClass = 'btn-gold w-full sm:w-auto text-center';

  const renderAppPromptCta = (variant: 'gold' | 'outline') => {
    if (!showAppPrompt) return null;
    const cls = variant === 'gold' ? goldButtonClass : outlineButtonClass;
    return (
      <button type="button" onClick={() => void triggerInstall()} className={cls}>
        Get LAMT Live App
      </button>
    );
  };

  return (
                <div
                  key={comp.id}
                  className="flex flex-col justify-between gap-2 py-1"
                >
                  <div>
                    <div className="flex flex-wrap items-baseline justify-between gap-2">
                      <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
                        <span className="text-base sm:text-lg font-extrabold text-[var(--ucla-gold)]">
                          {comp.name || 'LAMT Event'}
                        </span>
                        {comp.subtitle && (
                          <>
                            <span className="text-white/75" aria-hidden="true">·</span>
                            <span className="text-sm sm:text-base font-medium text-white/90">
                              {comp.subtitle}
                            </span>
                          </>
                        )}
                      </div>
                      {siteMode === 'tournament' && (!cd || cd.passed) && (
                        <span className="inline-flex items-center gap-1.5 text-xs font-extrabold uppercase tracking-wider text-white">
                          <span className="h-2 w-2 rounded-full bg-[var(--ucla-gold)]" aria-hidden="true" />
                          Live Today
                        </span>
                      )}
                    </div>
                    {dateLabel && (
                      <p className="mt-1 text-[13px] font-bold text-white/85">{dateLabel}</p>
                    )}
                  </div>

                  {cd && !cd.passed && (
                    <div className="text-base font-semibold tabular-nums text-white">
                      {cd.days}d · {String(cd.hours).padStart(2, '0')}h ·{' '}
                      {String(cd.minutes).padStart(2, '0')}m ·{' '}
                      {String(cd.seconds).padStart(2, '0')}s
                    </div>
                  )}
                  {cd && cd.passed && siteMode === 'countdown' && (
                    <div className="text-sm font-extrabold uppercase tracking-wider text-white">
                      {cd.sameDay ? 'Today' : 'Event Date Reached'}
                    </div>
                  )}

                  {canRegisterHere && (
                    <div className="pt-1">
                      <a
                        href={comp.registerUrl}
                        target={comp.registerUrl.startsWith('/') ? undefined : '_blank'}
                        rel={comp.registerUrl.startsWith('/') ? undefined : 'noreferrer'}
                        className="inline-flex w-full sm:w-auto items-center justify-center border-2 border-[var(--ucla-gold)] bg-[var(--ucla-gold)] px-4 py-2 text-xs sm:text-sm font-extrabold uppercase tracking-wide text-[var(--ucla-blue-deep)] transition-colors hover:bg-[var(--ucla-blue-deep)] hover:text-white"
                      >
                        Register {comp.name ? `for ${comp.name}` : ''} →
                      </a>
                    </div>
                  )}
                </div>
              );
            })}
            </div>
            {!visibleComps.some((c) => /blue/i.test(c.name)) && (
              <p className="mb-6 text-sm text-white/75">
                LAMT Blue · Middle School &amp; Below · Coming May 2027
              </p>
            )}
          </>
        )}

        <div className="hero-enter enter-run flex flex-col sm:flex-row sm:flex-wrap gap-3" data-delay="2">
          {siteMode === 'tournament' && (
            <>
              <Link href="/live" className="btn-gold w-full sm:w-auto text-center">
                Go to Live Site
              </Link>
              <a
                href="#email-signup"
                className="inline-flex w-full sm:w-auto items-center justify-center min-h-[3.25rem] border-2 border-white/75 px-6 py-3.5 text-base font-extrabold text-white transition-colors hover:border-[var(--ucla-gold)] hover:bg-[var(--ucla-gold)] hover:text-[var(--ucla-blue-deep)]"
              >
                Sign up for emails
              </a>
            </>
          )}

          {siteMode === 'countdown' && singleOpenComp && (
            <>
              <a
                href={singleOpenComp.registerUrl}
                target={singleOpenComp.registerUrl.startsWith('/') ? undefined : '_blank'}
                rel={singleOpenComp.registerUrl.startsWith('/') ? undefined : 'noreferrer'}
                className={goldButtonClass}
              >
                {singleOpenComp.name ? `Register for ${singleOpenComp.name}` : 'Register'}
              </a>
              {renderAppPromptCta('outline')}
              <a href="#email-signup" className={outlineButtonClass}>
                Sign up for emails
              </a>
            </>
          )}

          {siteMode === 'countdown' && !singleOpenComp && (
            <>
              {renderAppPromptCta('gold')}
              <a href="#email-signup" className={outlineButtonClass}>
                Sign up for emails
              </a>
            </>
          )}

          {siteMode === 'offseason' && (
            <>
              <a href="#email-signup" className={goldButtonClass}>
                Sign up for emails
              </a>
              {renderAppPromptCta('outline')}
            </>
          )}
        </div>
      </div>
    </section>
  );
}
