'use client';

import { useEffect, useState } from 'react';
import Image from 'next/image';
import Link from 'next/link';
import QRCode from 'qrcode';
import { api } from '../lib/api';
import { parseSiteSettings, siteModeToTournamentMode, type SiteMode } from '../lib/settings';

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

const LIVE_URL = 'https://live.lamt.net';

function ShareIcon() {
  return (
    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="square" aria-hidden="true">
      <path d="M12 3v12" />
      <path d="m7 8 5-5 5 5" />
      <path d="M5 13v7h14v-7" />
    </svg>
  );
}

function PlusSquareIcon() {
  return (
    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="square" aria-hidden="true">
      <rect x="3" y="3" width="18" height="18" />
      <path d="M12 8v8M8 12h8" />
    </svg>
  );
}

function BellStepIcon() {
  return (
    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="square" aria-hidden="true">
      <path d="M18 8A6 6 0 0 0 6 8c0 7-3 9-3 9h18s-3-2-3-9" />
      <path d="M13.73 21a2 2 0 0 1-3.46 0" />
    </svg>
  );
}

export default function AppInstallPage() {
  const [qrSvg, setQrSvg] = useState<string>('');
  const [copied, setCopied] = useState(false);
  const [isIos, setIsIos] = useState(false);
  const [isAndroid, setIsAndroid] = useState(false);
  const [isInAppBrowser, setIsInAppBrowser] = useState(false);
  const [isStandalone, setIsStandalone] = useState(false);
  const [installPrompt, setInstallPrompt] = useState<BeforeInstallPromptEvent | null>(null);
  const [installMessage, setInstallMessage] = useState<string | null>(null);
  const [siteMode, setSiteMode] = useState<SiteMode>('offseason');
  const [eventName, setEventName] = useState('LAMT Live');

  useEffect(() => {
    QRCode.toString(LIVE_URL, {
      type: 'svg',
      width: 200,
      margin: 1,
      color: { dark: '#0F2439', light: '#FFFFFF' },
    })
      .then(setQrSvg)
      .catch(() => {});

    const ua = navigator.userAgent || '';
    const ios =
      /iPad|iPhone|iPod/.test(ua) ||
      (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
    const android = /Android/i.test(ua);
    const inApp = /(Instagram|FBAN|FBAV|Discord|GSA\/|Line\/|MicroMessenger|Snapchat|Twitter|LinkedInApp)/i.test(ua);
    const standalone =
      window.matchMedia('(display-mode: standalone)').matches ||
      Boolean((navigator as { standalone?: boolean }).standalone);

    setIsIos(ios);
    setIsAndroid(android);
    setIsInAppBrowser(inApp);
    setIsStandalone(standalone);

    const onBeforeInstall = (e: Event) => {
      e.preventDefault();
      setInstallPrompt(e as BeforeInstallPromptEvent);
    };
    const onAppInstalled = () => {
      setInstallPrompt(null);
      setIsStandalone(true);
      setInstallMessage('LAMT Live is installed on this device.');
    };

    window.addEventListener('beforeinstallprompt', onBeforeInstall);
    window.addEventListener('appinstalled', onAppInstalled);

    api
      .getLiveState()
      .then((res) => {
        const parsed = parseSiteSettings(res.settings);
        setSiteMode(parsed.siteMode);
        if (res.siteConfig?.eventName?.trim()) {
          setEventName(res.siteConfig.eventName.trim());
        }
      })
      .catch(() => {});

    return () => {
      window.removeEventListener('beforeinstallprompt', onBeforeInstall);
      window.removeEventListener('appinstalled', onAppInstalled);
    };
  }, []);

  async function copyLiveLink() {
    try {
      await navigator.clipboard.writeText(LIVE_URL);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {}
  }

  async function handleAndroidInstall() {
    if (!installPrompt) {
      setInstallMessage('Tap your browser menu (⋮) → Install app or Add to Home Screen, or open LAMT Live below.');
      return;
    }
    try {
      await installPrompt.prompt();
      const choice = await installPrompt.userChoice;
      if (choice.outcome === 'accepted') {
        setInstallPrompt(null);
        setInstallMessage('LAMT Live installed! Open it from your Home Screen.');
      }
    } catch {
      setInstallMessage('Open LAMT Live below and tap Install in your browser bar.');
    }
  }

  const modeLabel = siteModeToTournamentMode(siteMode) === 'LIVE_DAY' ? 'Tournament Day Active' : 'Pre-Launch & Countdown Ready';

  return (
    <div className="page-shell">
      <header className="page-hero">
        <h1 className="page-title hero-animate-words">
          <span className="word">LAMT Live App</span>
        </h1>
      </header>

      {isInAppBrowser && (
        <div
          role="alert"
          className="mb-8 border-2 border-[var(--ucla-gold)] bg-[var(--ucla-gold)]/15 p-4 text-sm font-bold text-[var(--color-text)]"
        >
          In-app browser detected. Tap <span className="font-extrabold">•••</span> or the Safari / browser icon and
          choose <span className="font-extrabold">Open in {isIos ? 'Safari' : 'Browser'}</span> to install LAMT Live to your Home Screen.
        </div>
      )}

      {/* Split Desktop / Mobile Responsive Install Hub */}
      <section className="border-t border-[var(--color-divider)] py-10">
        <div className="grid gap-10 lg:grid-cols-[minmax(0,1fr)_360px] lg:items-start">
          <div className="grid gap-6">
            <div>
              <span className="inline-block border border-[var(--color-border)] px-2.5 py-1 text-xs font-extrabold uppercase tracking-[0.14em] text-[var(--ucla-blue)] dark:text-[var(--ucla-gold)]">
                {modeLabel}
              </span>
              <h2 className="mt-3 text-2xl sm:text-3xl font-extrabold text-[var(--color-text)]">
                Install on your phone before tournament day
              </h2>
              <p className="mt-2 max-w-2xl text-base leading-relaxed text-[var(--color-text-secondary)]">
                Get offline schedules, UCLA campus maps for Dodd Hall and Dickson Court North, push notifications for room updates, and tournament-day Help Desk chat.
              </p>
            </div>

            {/* Direct CTA buttons */}
            <div className="flex flex-wrap items-center gap-3">
              {isAndroid || installPrompt ? (
                <button
                  type="button"
                  onClick={handleAndroidInstall}
                  className="btn-filled !w-auto !px-5 active:scale-[0.98]"
                >
                  {installPrompt ? 'Install LAMT Live App' : 'Install on Android / Chrome'}
                </button>
              ) : null}

              <Link href="/live" className="btn-gold !w-auto !px-5 active:scale-[0.98]">
                Open LAMT Live →
              </Link>

              <button
                type="button"
                onClick={copyLiveLink}
                className="btn-outline !w-auto !px-4 active:scale-[0.98]"
              >
                {copied ? 'Copied!' : 'Copy live.lamt.net'}
              </button>
            </div>

            {isStandalone && (
              <p className="text-sm font-extrabold text-[#16a34a]">
                ✓ Already running in standalone app mode.
              </p>
            )}
            {installMessage && (
              <p className="border-l-2 border-[var(--ucla-gold)] pl-3 text-sm font-bold text-[var(--color-text)]">
                {installMessage}
              </p>
            )}

            {/* QR Code + Desktop Handoff */}
            <div className="grid gap-5 border-2 border-[var(--color-border)] bg-[var(--color-surface)] p-5 sm:grid-cols-[auto_1fr] sm:items-center">
              <div className="justify-self-start border-2 border-[#0F2439] bg-white p-3">
                {qrSvg ? (
                  <div
                    className="h-[156px] w-[156px] [&>svg]:h-full [&>svg]:w-full"
                    aria-label={`QR code for ${LIVE_URL}`}
                    dangerouslySetInnerHTML={{ __html: qrSvg }}
                  />
                ) : (
                  <div className="h-[156px] w-[156px] bg-[#E8EEF5]" />
                )}
              </div>
              <div className="grid gap-2">
                <p className="label-caps">Scan on Phone</p>
                <p className="text-base font-extrabold text-[var(--color-text)]">
                  Point your phone camera at the QR code to open {LIVE_URL}
                </p>
                <p className="text-sm text-[var(--color-text-secondary)]">
                  Works directly on iOS Safari and Android Chrome — no App Store download needed.
                </p>
              </div>
            </div>

            {/* Visual 3-step iOS & Android Instructions */}
            <div className="grid gap-4">
              <h3 className="text-lg font-extrabold text-[var(--color-text)]">
                {isIos ? 'iPhone / iPad Safari Steps' : 'How to Add to Home Screen (iOS & Android)'}
              </h3>
              <div className="grid gap-3 sm:grid-cols-3">
                <div className="border border-[var(--color-divider)] bg-[var(--color-surface)] p-4">
                  <div className="flex items-center justify-between text-[var(--ucla-blue)] dark:text-[var(--ucla-gold)]">
                    <span className="text-xs font-extrabold uppercase tracking-wider">Step 1</span>
                    <ShareIcon />
                  </div>
                  <p className="mt-2 font-extrabold text-sm text-[var(--color-text)]">
                    {isIos ? 'Tap Share in Safari' : 'Open Browser Menu'}
                  </p>
                  <p className="mt-1 text-xs text-[var(--color-text-secondary)]">
                    On iOS Safari, tap the Share icon in the bottom bar. On Android Chrome, tap the ⋮ menu.
                  </p>
                </div>

                <div className="border border-[var(--color-divider)] bg-[var(--color-surface)] p-4">
                  <div className="flex items-center justify-between text-[var(--ucla-blue)] dark:text-[var(--ucla-gold)]">
                    <span className="text-xs font-extrabold uppercase tracking-wider">Step 2</span>
                    <PlusSquareIcon />
                  </div>
                  <p className="mt-2 font-extrabold text-sm text-[var(--color-text)]">
                    Add to Home Screen
                  </p>
                  <p className="mt-1 text-xs text-[var(--color-text-secondary)]">
                    Scroll down and tap <strong>Add to Home Screen</strong> (or <strong>Install App</strong>).
                  </p>
                </div>

                <div className="border border-[var(--color-divider)] bg-[var(--color-surface)] p-4">
                  <div className="flex items-center justify-between text-[var(--ucla-blue)] dark:text-[var(--ucla-gold)]">
                    <span className="text-xs font-extrabold uppercase tracking-wider">Step 3</span>
                    <BellStepIcon />
                  </div>
                  <p className="mt-2 font-extrabold text-sm text-[var(--color-text)]">
                    Enable Push Alerts
                  </p>
                  <p className="mt-1 text-xs text-[var(--color-text-secondary)]">
                    Launch the icon from your Home Screen and tap <strong>Notify me</strong> for live updates.
                  </p>
                </div>
              </div>
            </div>
          </div>

          {/* Mobile App Interactive Preview Mockup */}
          <aside className="mx-auto w-full max-w-[360px] border-2 border-[var(--color-border)] bg-[var(--color-surface)]">
            <div className="flex items-center justify-between border-b-2 border-[var(--color-divider)] px-4 py-3">
              <div className="flex items-center gap-2">
                <Image
                  src="/LAMTBear.png"
                  alt="LAMT Bear"
                  width={28}
                  height={22}
                  className="h-6 w-auto object-contain"
                />
                <span className="text-sm font-extrabold text-[var(--color-text)]">
                  LAMT <span className="text-[var(--ucla-blue)] dark:text-[var(--ucla-gold)]">Live</span>
                </span>
              </div>
              <span className="border border-[var(--color-divider)] px-1.5 py-0.5 text-[10px] font-extrabold uppercase tracking-wider text-[var(--color-text-muted)]">
                PWA
              </span>
            </div>

            <div className="grid gap-3 p-4">
              <div className="bg-[var(--ucla-blue)] p-4 text-white dark:border dark:border-[var(--ucla-blue)] dark:bg-[#000000]">
                <p className="text-[10px] font-extrabold uppercase tracking-[0.14em] text-[var(--ucla-gold)]">
                  {eventName}
                </p>
                <p className="mt-1.5 text-lg font-extrabold leading-tight">
                  Schedules, Campus Maps & Live Alerts
                </p>
                <p className="mt-1 text-xs text-white/85">
                  Cached locally for basement lecture halls at UCLA.
                </p>
              </div>

              <div className="grid gap-2 border border-[var(--color-divider)] p-3 text-xs">
                <div className="flex items-center justify-between font-extrabold text-[var(--color-text)]">
                  <span>1. Opening Ceremony</span>
                  <span className="tabular-nums text-[var(--color-text-muted)]">Dodd 147</span>
                </div>
                <div className="flex items-center justify-between font-extrabold text-[var(--ucla-blue)] dark:text-[var(--ucla-gold)]">
                  <span>2. Individual Rounds</span>
                  <span className="tabular-nums">Dodd Hall</span>
                </div>
                <div className="flex items-center justify-between font-extrabold text-[var(--color-text)]">
                  <span>3. Campus Guide & Help</span>
                  <span className="tabular-nums text-[var(--color-text-muted)]">Dickson Ct</span>
                </div>
              </div>

              <Link
                href="/live"
                className="btn-filled !min-h-[44px] h-11 text-xs"
              >
                Launch Live Preview →
              </Link>
            </div>
          </aside>
        </div>
      </section>
    </div>
  );
}
