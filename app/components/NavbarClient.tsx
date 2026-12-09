'use client';

import { useEffect, useRef, useState } from 'react';
import Image from 'next/image';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { api } from '../lib/api';
import { getOpenRegistrations, parseSiteSettings, type Competition, type SiteMode } from '../lib/settings';

type NavLink = { href: string; label: string; external: boolean; live?: boolean };

const BASE_LINKS: NavLink[] = [
  { href: '/', label: 'HOME', external: false },
  { href: '/about', label: 'ABOUT', external: false },
  { href: '/archive', label: 'ARCHIVE', external: false },
  { href: '/rules', label: 'RULES', external: false },
  { href: '/faq', label: 'FAQ', external: false },
  { href: '/sponsorships', label: 'SPONSORS', external: false },
  { href: '/app', label: 'APP', external: false },
];

const BANNER_DISMISS_KEY = 'lamt-live-banner-dismissed';
const APP_BANNER_DISMISS_KEY = 'lamt-app-banner-dismissed';

export default function NavbarClient() {
  const [menuOpen, setMenuOpen] = useState(false);
  const [regDropdownOpen, setRegDropdownOpen] = useState(false);
  const [menuHeight, setMenuHeight] = useState(0);
  const [siteMode, setSiteMode] = useState<SiteMode>('offseason');
  const [competitions, setCompetitions] = useState<Competition[]>([]);
  const [bannerDismissed, setBannerDismissed] = useState(false);
  const regDropdownRef = useRef<HTMLDivElement | null>(null);
  const pathname = usePathname();

  useEffect(() => {
    setMenuOpen(false);
    setRegDropdownOpen(false);
  }, [pathname]);

  useEffect(() => {
    let active = true;
    const loadSettings = () => {
      api
        .getSettings()
        .then(({ settings }) => {
          if (!active) return;
          const parsed = parseSiteSettings(settings);
          setSiteMode(parsed.siteMode);
          setCompetitions(parsed.competitions);
          try {
            if (parsed.siteMode === 'tournament') {
              setBannerDismissed(sessionStorage.getItem(BANNER_DISMISS_KEY) === '1');
            } else if (parsed.siteMode === 'countdown') {
              setBannerDismissed(sessionStorage.getItem(APP_BANNER_DISMISS_KEY) === '1');
            } else {
              sessionStorage.removeItem(BANNER_DISMISS_KEY);
              sessionStorage.removeItem(APP_BANNER_DISMISS_KEY);
              setBannerDismissed(false);
            }
          } catch {}
        })
        .catch(() => {});
    };

    loadSettings();
    window.addEventListener('lamt:settings-updated', loadSettings);
    return () => {
      active = false;
      window.removeEventListener('lamt:settings-updated', loadSettings);
    };
  }, [pathname]);

  useEffect(() => {
    if (!regDropdownOpen) return;
    const onPointerDown = (e: MouseEvent) => {
      if (regDropdownRef.current && !regDropdownRef.current.contains(e.target as Node)) {
        setRegDropdownOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setRegDropdownOpen(false);
    };
    document.addEventListener('mousedown', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [regDropdownOpen]);

  function dismissBanner() {
    setBannerDismissed(true);
    try {
      sessionStorage.setItem(isTournament ? BANNER_DISMISS_KEY : APP_BANNER_DISMISS_KEY, '1');
    } catch {}
  }

  const linkClass =
    'nav-link whitespace-nowrap font-extrabold text-xl min-[1160px]:text-2xl uppercase tracking-wide text-white transition-opacity duration-200 hover:opacity-70';

  const isTournament = siteMode === 'tournament';
  const isCountdown = siteMode === 'countdown';
  const showBanner =
    !bannerDismissed &&
    ((isTournament && pathname !== '/live') || (isCountdown && pathname !== '/app' && pathname !== '/live'));
  const openRegs = siteMode === 'offseason' ? [] : getOpenRegistrations(competitions);

  const navLinks: NavLink[] = isTournament
    ? [...BASE_LINKS, { href: '/live', label: 'TOURNAMENT DAY', external: false, live: true }]
    : BASE_LINKS;

  if (pathname.startsWith('/live')) {
    return null;
  }

  return (
    <>
      {showBanner && (
        <div
          role="region"
          aria-label="Tournament Day live announcement"
          className="relative z-[70] w-full border-b-2 border-[var(--ucla-blue-deep)]/20 bg-[var(--ucla-gold)] text-[var(--ucla-blue-deep)]"
        >
          <div className="mx-auto flex max-w-[1600px] items-center justify-between gap-3 px-4 py-2 min-[901px]:px-8">
            <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1.5 text-xs sm:text-sm font-extrabold">
              <span className="inline-flex items-center gap-2 uppercase tracking-wider">
                <span className="h-2.5 w-2.5 shrink-0 rounded-full bg-[#B33A2B] animate-pulse" aria-hidden="true" />
                {isTournament ? 'Tournament Day is live' : 'Pre-download the LAMT Live app for live schedules & campus maps'}
              </span>
              <Link
                href={isTournament ? '/live' : '/app'}
                className="inline-flex items-center bg-[var(--ucla-blue-deep)] px-3 py-1 text-xs font-extrabold uppercase tracking-wide text-white transition-opacity hover:opacity-90"
              >
                {isTournament ? 'Go to Live Site →' : 'Get LAMT Live →'}
              </Link>
            </div>
            <button
              type="button"
              onClick={dismissBanner}
              aria-label="Dismiss Tournament Day banner"
              className="flex h-8 w-8 shrink-0 items-center justify-center text-[var(--ucla-blue-deep)] transition-colors hover:bg-black/10"
            >
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="square" aria-hidden="true">
                <path d="M18 6 6 18M6 6l12 12" />
              </svg>
            </button>
          </div>
        </div>
      )}

      <header className="relative z-[60] w-full bg-[var(--ucla-blue)] dark:bg-[#000000] transition-colors duration-300">
        {/* Desktop shell at 901px+ */}
        <div className="mx-auto hidden h-[7.875rem] max-w-[1600px] items-center justify-between px-6 min-[901px]:flex min-[901px]:px-8">
          <Link href="/" className="flex shrink-0 items-center gap-3 font-extrabold tracking-wide text-white transition-all hover:opacity-70">
            <Image src="/LAMTBear.png" alt="Los Angeles Math Tournament" width={85} height={85} className="object-contain py-1" />
          </Link>
          <nav className="site-nav relative flex items-center gap-x-6 min-[901px]:gap-x-[clamp(1.5rem,3.5vw,4.25rem)]" aria-label="Primary">
            {navLinks.map(({ href, label, live }) => {
              const isHome = href === '/' && pathname === '/';
              if (isHome) return null;
              const active = href === '/' ? pathname === '/' : pathname.startsWith(href);
              return (
                <Link
                  key={href}
                  href={href}
                  className={
                    live
                      ? `${linkClass} inline-flex items-center gap-2 border-2 border-[var(--ucla-gold)]/70 px-2.5 py-1.5 text-[var(--ucla-gold)] hover:border-[var(--ucla-gold)] hover:opacity-100`
                      : linkClass
                  }
                  data-active={active ? 'true' : undefined}
                  aria-current={active ? 'page' : undefined}
                >
                  {live && <span className="h-2 w-2 rounded-full bg-[var(--ucla-gold)]" aria-hidden="true" />}
                  {label}
                </Link>
              );
            })}

            {openRegs.length === 1 && (
              <a
                href={openRegs[0].registerUrl}
                target={openRegs[0].registerUrl.startsWith('/') ? undefined : '_blank'}
                rel={openRegs[0].registerUrl.startsWith('/') ? undefined : 'noreferrer'}
                className={`${linkClass} border-2 border-[var(--ucla-gold)] px-2.5 py-1.5 min-[1180px]:px-3 min-[1180px]:py-2 text-[var(--ucla-gold)] hover:bg-[var(--ucla-gold)] hover:text-[var(--ucla-blue-deep)] hover:opacity-100`}
              >
                REGISTER
              </a>
            )}

            {openRegs.length >= 2 && (
              <div ref={regDropdownRef} className="relative">
                <button
                  type="button"
                  onClick={() => setRegDropdownOpen((v) => !v)}
                  aria-expanded={regDropdownOpen}
                  aria-haspopup="menu"
                  className={`${linkClass} inline-flex items-center gap-1.5 border-2 border-[var(--ucla-gold)] px-2.5 py-1.5 min-[1180px]:px-3 min-[1180px]:py-2 text-[var(--ucla-gold)] hover:bg-[var(--ucla-gold)] hover:text-[var(--ucla-blue-deep)] hover:opacity-100`}
                >
                  REGISTER
                  <span aria-hidden="true" className="text-xs">{regDropdownOpen ? '▴' : '▾'}</span>
                </button>
                {regDropdownOpen && (
                  <div
                    role="menu"
                    className="absolute right-0 top-full z-[80] mt-2 min-w-[15rem] border-2 border-[var(--ucla-gold)] bg-[var(--ucla-blue-deep)] p-1.5 shadow-lg"
                  >
                    {openRegs.map((comp) => (
                      <a
                        key={comp.id}
                        role="menuitem"
                        href={comp.registerUrl}
                        target={comp.registerUrl.startsWith('/') ? undefined : '_blank'}
                        rel={comp.registerUrl.startsWith('/') ? undefined : 'noreferrer'}
                        onClick={() => setRegDropdownOpen(false)}
                        className="flex items-center justify-between gap-3 px-3 py-2.5 text-sm font-extrabold text-white transition-colors hover:bg-[var(--ucla-gold)] hover:text-[var(--ucla-blue-deep)]"
                      >
                        <span className="truncate">{comp.name || 'Register'}</span>
                        <span aria-hidden="true">↗</span>
                      </a>
                    ))}
                  </div>
                )}
              </div>
            )}
          </nav>
        </div>

        <div className="flex h-24 items-center justify-between px-4 max-[900px]:flex min-[901px]:hidden">
          <Link href="/" className="flex flex-1 flex-col items-start gap-1 text-left font-extrabold tracking-wide text-white">
            <Image src="/LAMTBear.png" alt="Los Angeles Math Tournament" width={72} height={72} className="object-contain" />
          </Link>
          <button
            type="button"
            onClick={() => setMenuOpen((open) => !open)}
            aria-label="Toggle menu"
            aria-expanded={menuOpen}
            className="flex flex-col gap-1.5 p-2"
          >
            <span className={`block h-0.5 w-6 bg-white transition-all duration-300 ${menuOpen ? 'translate-y-2 rotate-45' : ''}`} />
            <span className={`block h-0.5 w-6 bg-white transition-all duration-300 ${menuOpen ? 'opacity-0' : ''}`} />
            <span className={`block h-0.5 w-6 bg-white transition-all duration-300 ${menuOpen ? '-translate-y-2 -rotate-45' : ''}`} />
          </button>
        </div>

        <nav
          className={`overflow-hidden border-t bg-[var(--ucla-blue)] dark:bg-[#000000] min-[901px]:hidden ${
            menuOpen ? 'border-white/20' : 'border-transparent'
          }`}
          aria-label="Mobile"
          aria-hidden={!menuOpen}
          style={{
            maxHeight: menuOpen ? `${menuHeight}px` : '0px',
            visibility: menuOpen ? 'visible' : 'hidden',
            transition: `max-height 320ms cubic-bezier(0.33, 0, 0.2, 1), border-color 200ms ease, visibility 0s linear ${
              menuOpen ? '0s' : '320ms'
            }`,
          }}
        >
          <div
            className="flex flex-col gap-5 px-6 py-4"
            ref={(el) => {
              if (el) setMenuHeight(el.scrollHeight);
            }}
          >
            {navLinks.map(({ href, label, live }, i) => {
              const isHome = href === '/' && pathname === '/';
              if (isHome) return null;
              const active = href === '/' ? pathname === '/' : pathname.startsWith(href);
              const mobileClass = live
                ? 'inline-flex items-center gap-2 text-lg font-extrabold uppercase tracking-wide text-[var(--ucla-gold)] transition-opacity hover:opacity-70'
                : 'text-lg font-extrabold uppercase tracking-wide text-white transition-opacity hover:opacity-70';
              const reveal = {
                opacity: menuOpen ? 1 : 0,
                transform: menuOpen ? 'translateY(0)' : 'translateY(-6px)',
                transition: `opacity 240ms ease ${menuOpen ? 60 + i * 45 : 0}ms, transform 240ms ease ${
                  menuOpen ? 60 + i * 45 : 0
                }ms`,
              };

              return (
                <Link
                  key={href}
                  href={href}
                  className={mobileClass}
                  aria-current={active ? 'page' : undefined}
                  style={{
                    ...reveal,
                    textDecorationLine: active ? 'underline' : 'none',
                    textUnderlineOffset: '6px',
                    textDecorationThickness: '2px',
                    textDecorationColor: 'var(--ucla-gold)',
                  }}
                  onClick={() => setMenuOpen(false)}
                >
                  {live && <span className="h-2 w-2 rounded-full bg-[var(--ucla-gold)]" aria-hidden="true" />}
                  {label}
                </Link>
              );
            })}

            {openRegs.map((comp, idx) => (
              <a
                key={comp.id}
                href={comp.registerUrl}
                target={comp.registerUrl.startsWith('/') ? undefined : '_blank'}
                rel={comp.registerUrl.startsWith('/') ? undefined : 'noreferrer'}
                className="inline-flex items-center justify-between border-2 border-[var(--ucla-gold)] px-3 py-2 text-base font-extrabold uppercase tracking-wide text-[var(--ucla-gold)] transition-colors hover:bg-[var(--ucla-gold)] hover:text-[var(--ucla-blue-deep)]"
                style={{
                  opacity: menuOpen ? 1 : 0,
                  transform: menuOpen ? 'translateY(0)' : 'translateY(-6px)',
                  transition: `opacity 240ms ease ${menuOpen ? 60 + (navLinks.length + idx) * 45 : 0}ms, transform 240ms ease ${
                    menuOpen ? 60 + (navLinks.length + idx) * 45 : 0
                  }ms`,
                }}
                onClick={() => setMenuOpen(false)}
              >
                <span>{openRegs.length > 1 && comp.name ? `REGISTER · ${comp.name}` : 'REGISTER'}</span>
                <span aria-hidden="true">↗</span>
              </a>
            ))}
          </div>
        </nav>
      </header>
    </>
  );
}
