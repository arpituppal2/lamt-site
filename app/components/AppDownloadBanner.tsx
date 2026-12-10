'use client';

import { useEffect, useState } from 'react';
import { usePathname } from 'next/navigation';
import QRCode from 'qrcode';
import { useInstallPlatform, useIsPwaApp } from '../lib/pwa';

// Laptops and larger screens. Phones get the install button on /live instead.
const DESKTOP_QUERY = '(min-width: 1024px)';
const DISMISS_KEY = 'lamt-download-banner-dismissed';

// The link the phone gets. `install=1` tells /live to ask for the app once it loads.
function phoneAppUrl() {
  const origin = typeof window === 'undefined' ? 'https://lamt.net' : window.location.origin;
  return `${origin}/live?install=1`;
}

export default function AppDownloadBanner() {
  const pathname = usePathname();
  const isLivePwa = useIsPwaApp(pathname);
  const { isStandalone } = useInstallPlatform();
  const [isDesktop, setIsDesktop] = useState(false);
  const [dismissed, setDismissed] = useState(true);
  const [qr, setQr] = useState<string | null>(null);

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

  useEffect(() => {
    if (!visible || qr) return;
    let active = true;
    QRCode.toDataURL(phoneAppUrl(), { margin: 1, width: 160, errorCorrectionLevel: 'M' })
      .then((url) => {
        if (active) setQr(url);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [visible, qr]);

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
      <div className="mx-auto flex max-w-[1600px] items-center gap-4 px-4 py-2 min-[1150px]:px-8">
        {qr ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img
            src={qr}
            alt="QR code that opens LAMT Live on your phone"
            width={64}
            height={64}
            className="h-16 w-16 shrink-0 border-2 border-white bg-white"
          />
        ) : (
          <span className="h-16 w-16 shrink-0 bg-white/10" aria-hidden="true" />
        )}

        <div className="min-w-0 flex-1">
          <p className="text-xs font-extrabold uppercase tracking-wider sm:text-sm">
            Download the LAMT Live App for updates
          </p>
          <p className="mt-0.5 text-[11px] leading-snug text-white/80 sm:text-xs">
            Scan the QR code with your phone. The app install prompt opens there.
          </p>
          <a
            href="/live"
            className="mt-0.5 inline-block text-[11px] font-extrabold text-[var(--ucla-gold)] underline underline-offset-2 hover:opacity-80 sm:text-xs"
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
