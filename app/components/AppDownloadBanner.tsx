'use client';

import { useEffect, useState } from 'react';
import { usePathname } from 'next/navigation';
import { useInstallPlatform, useIsPwaApp } from '../lib/pwa';

// Laptops and larger screens. Phones get the install button on /live instead.
const DESKTOP_QUERY = '(min-width: 1024px)';
const DISMISS_KEY = 'lamt-download-banner-dismissed';

export default function AppDownloadBanner() {
  const pathname = usePathname();
  const isLivePwa = useIsPwaApp(pathname);
  const { isStandalone } = useInstallPlatform();
  const [isDesktop, setIsDesktop] = useState(false);
  const [dismissed, setDismissed] = useState(true);

  useEffect(() => {
    const mq = window.matchMedia(DESKTOP_QUERY);
    const sync = () => setIsDesktop(mq.matches);
    // Read the screen size and the stored choice on the next frame, not during this render pass.
    const raf = window.requestAnimationFrame(() => {
      sync();
      try {
        setDismissed(sessionStorage.getItem(DISMISS_KEY) === '1');
      } catch {
        setDismissed(false);
      }
    });
    mq.addEventListener?.('change', sync);
    return () => {
      window.cancelAnimationFrame(raf);
      mq.removeEventListener?.('change', sync);
    };
  }, []);

  // Not on phones, not inside the app, and not after the visitor closes it.
  const visible = isDesktop && !dismissed && !isStandalone && !isLivePwa;

  if (!visible) return null;

  function dismiss() {
    setDismissed(true);
    try {
      sessionStorage.setItem(DISMISS_KEY, '1');
    } catch {}
  }

  return (
    <div
      role="region"
      aria-label="Download the LAMT Live app"
      className="relative z-[70] w-full border-b-2 border-white/15 bg-[var(--ucla-blue-deep)] text-white"
    >
      <div className="mx-auto flex max-w-[1600px] items-center gap-4 px-4 py-2.5 min-[1150px]:px-8">
        <div className="flex min-w-0 flex-1 flex-wrap items-baseline gap-x-4 gap-y-1">
          <p className="text-xs font-extrabold uppercase tracking-wider sm:text-sm">
            Download the LAMT Live App for updates
          </p>
          <a
            href="/live"
            className="text-[11px] font-extrabold text-[var(--ucla-gold)] underline underline-offset-2 hover:opacity-80 sm:text-xs"
          >
            Go to LAMT Live →
          </a>
        </div>

        <button
          type="button"
          onClick={dismiss}
          aria-label="Dismiss app download banner"
          className="flex h-8 w-8 shrink-0 items-center justify-center text-white transition-colors hover:bg-white/15"
        >
          <svg
            width="16"
            height="16"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2.5"
            strokeLinecap="square"
            aria-hidden="true"
          >
            <path d="M18 6 6 18M6 6l12 12" />
          </svg>
        </button>
      </div>
    </div>
  );
}
