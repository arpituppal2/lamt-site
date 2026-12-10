'use client';

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  useRef,
  type ReactNode,
} from 'react';
import Link from 'next/link';

export interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

export interface InstallPlatformState {
  isStandalone: boolean;
  isIosOrIpad: boolean;
  isIpad: boolean;
  isIosInApp: boolean;
  isAndroid: boolean;
  deferredInstallPrompt: BeforeInstallPromptEvent | null;
  showAppPrompt: boolean;
  isInstallModalOpen: boolean;
  openInstallModal: () => void;
  closeInstallModal: () => void;
  triggerInstall: () => Promise<'accepted' | 'dismissed' | 'unavailable'>;
  // Opens the browser's install offer once, without a tap. Browsers ignore taps that did not come from a user.
  promptInstallOnce: () => Promise<'accepted' | 'dismissed' | 'unavailable'>;
}

const DEFAULT_STATE: InstallPlatformState = {
  isStandalone: false,
  isIosOrIpad: false,
  isIpad: false,
  isIosInApp: false,
  isAndroid: false,
  deferredInstallPrompt: null,
  showAppPrompt: false,
  isInstallModalOpen: false,
  openInstallModal: () => {},
  closeInstallModal: () => {},
  triggerInstall: async () => 'unavailable',
  promptInstallOnce: async () => 'unavailable',
};

const InstallContext = createContext<InstallPlatformState>(DEFAULT_STATE);

export function useInstallPlatform(): InstallPlatformState {
  return useContext(InstallContext);
}

function ShareSquareIcon() {
  return (
    <svg
      width="16"
      height="16"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2.2"
      strokeLinecap="square"
      strokeLinejoin="miter"
      aria-hidden="true"
      className="inline-block shrink-0 align-text-bottom text-[#226FA8]"
    >
      <path d="M12 3v12" />
      <path d="m7 8 5-5 5 5" />
      <path d="M5 13v8h14v-8" />
    </svg>
  );
}

export default function InstallProvider({ children }: { children: ReactNode }) {
  const [isStandalone, setIsStandalone] = useState(false);
  const [isIosOrIpad, setIsIosOrIpad] = useState(false);
  const [isIpad, setIsIpad] = useState(false);
  const [isIosInApp, setIsIosInApp] = useState(false);
  const [isAndroid, setIsAndroid] = useState(false);
  const [deferredInstallPrompt, setDeferredInstallPrompt] = useState<BeforeInstallPromptEvent | null>(null);
  const [isInstallModalOpen, setIsInstallModalOpen] = useState(false);
  // The install offer arrives after mount. Keep it in a ref so a timer can read the live value.
  const deferredRef = useRef<BeforeInstallPromptEvent | null>(null);

  useEffect(() => {
    const resolveFlags = () => {
      const standalone =
        window.matchMedia('(display-mode: standalone)').matches ||
        Boolean((window.navigator as { standalone?: boolean }).standalone);
      const ua = navigator.userAgent || '';
      const ipadDevice =
        /iPad/i.test(ua) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
      const iosOrIpad = /iPhone|iPad|iPod/i.test(ua) || ipadDevice;
      const inApp = iosOrIpad && /FBAN|FBAV|Instagram|Discord|Gmail|Line/i.test(ua);
      const android = /Android/i.test(ua);

      setIsStandalone(standalone);
      setIsIpad(ipadDevice);
      setIsIosOrIpad(iosOrIpad);
      setIsIosInApp(inApp);
      setIsAndroid(android);
    };

    const raf = window.requestAnimationFrame(resolveFlags);
    const mq = window.matchMedia('(display-mode: standalone)');
    const onMqChange = () => resolveFlags();
    mq.addEventListener?.('change', onMqChange);

    const onBeforeInstall = (e: Event) => {
      e.preventDefault();
      deferredRef.current = e as BeforeInstallPromptEvent;
      setDeferredInstallPrompt(e as BeforeInstallPromptEvent);
    };
    const onAppInstalled = () => {
      deferredRef.current = null;
      setDeferredInstallPrompt(null);
      setIsStandalone(true);
      setIsInstallModalOpen(false);
    };

    window.addEventListener('beforeinstallprompt', onBeforeInstall);
    window.addEventListener('appinstalled', onAppInstalled);

    return () => {
      window.cancelAnimationFrame(raf);
      mq.removeEventListener?.('change', onMqChange);
      window.removeEventListener('beforeinstallprompt', onBeforeInstall);
      window.removeEventListener('appinstalled', onAppInstalled);
    };
  }, []);

  useEffect(() => {
    if (!isInstallModalOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setIsInstallModalOpen(false);
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [isInstallModalOpen]);

  const openInstallModal = useCallback(() => setIsInstallModalOpen(true), []);
  const closeInstallModal = useCallback(() => setIsInstallModalOpen(false), []);

  const triggerInstall = useCallback(async () => {
    if (deferredInstallPrompt) {
      try {
        await deferredInstallPrompt.prompt();
        const { outcome } = await deferredInstallPrompt.userChoice;
        deferredRef.current = null;
        setDeferredInstallPrompt(null);
        if (outcome === 'accepted') {
          setIsStandalone(true);
          setIsInstallModalOpen(false);
          return 'accepted';
        }
        setIsInstallModalOpen(true);
        return 'dismissed';
      } catch {
        deferredRef.current = null;
        setDeferredInstallPrompt(null);
        setIsInstallModalOpen(true);
        return 'unavailable';
      }
    }
    setIsInstallModalOpen(true);
    return 'unavailable';
  }, [deferredInstallPrompt]);

  // Waits up to 10s for the browser's install offer, then opens it without a tap.
  // Used for a phone that arrives from the QR code on the laptop banner.
  const promptInstallOnce = useCallback(async () => {
    for (let i = 0; i < 40 && !deferredRef.current; i += 1) {
      await new Promise((resolve) => window.setTimeout(resolve, 250));
    }
    const event = deferredRef.current;
    if (!event) return 'unavailable';
    try {
      await event.prompt();
      const { outcome } = await event.userChoice;
      deferredRef.current = null;
      setDeferredInstallPrompt(null);
      if (outcome === 'accepted') {
        setIsStandalone(true);
        return 'accepted';
      }
    } catch {}
    return 'dismissed';
  }, []);

  const showAppPrompt =
    !isStandalone && (isIosOrIpad || isAndroid || Boolean(deferredInstallPrompt));

  const value = useMemo<InstallPlatformState>(
    () => ({
      isStandalone,
      isIosOrIpad,
      isIpad,
      isIosInApp,
      isAndroid,
      deferredInstallPrompt,
      showAppPrompt,
      isInstallModalOpen,
      openInstallModal,
      closeInstallModal,
      triggerInstall,
      promptInstallOnce,
    }),
    [
      isStandalone,
      isIosOrIpad,
      isIpad,
      isIosInApp,
      isAndroid,
      deferredInstallPrompt,
      showAppPrompt,
      isInstallModalOpen,
      openInstallModal,
      closeInstallModal,
      triggerInstall,
      promptInstallOnce,
    ],
  );

  return (
    <InstallContext.Provider value={value}>
      {children}

      {isInstallModalOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="install-lamt-modal-title"
          onClick={closeInstallModal}
          className="fixed inset-0 z-[100] flex items-center justify-center bg-[#0F2439]/70 p-4"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-md rounded-none border-2 border-[#0F2439] bg-[#EEF3F8] text-[#0F2439]"
          >
            <div className="flex items-center justify-between bg-[#226FA8] px-4 py-3 text-white">
              <h2
                id="install-lamt-modal-title"
                className="text-xs font-extrabold uppercase tracking-[0.12em]"
              >
                INSTALL LAMT LIVE
              </h2>
              <button
                type="button"
                onClick={closeInstallModal}
                aria-label="Close install instructions"
                className="flex h-7 w-7 items-center justify-center rounded-none text-lg font-bold leading-none text-white hover:bg-white/15"
              >
                ×
              </button>
            </div>
            <div className="h-[2px] w-full bg-[#FFD100]" />

            <div className="grid gap-3.5 p-4 text-sm leading-relaxed text-[#0F2439]">
              {isIosInApp ? (
                <>
                  <div className="border-l-4 border-[#FFD100] bg-white p-3 text-xs font-bold text-[#0F2439]">
                    You are viewing this inside an in-app browser. Apple only allows app installation from Safari.
                  </div>
                  <ol className="grid gap-2 text-sm font-medium text-[#0F2439]">
                    <li>
                      <span className="font-bold">1.</span> Tap the{' '}
                      <span className="font-bold">•••</span> or{' '}
                      <span className="font-bold">Compass (Safari)</span> button in the corner.
                    </li>
                    <li>
                      <span className="font-bold">2.</span> Select{' '}
                      <span className="font-bold">&ldquo;Open in Safari&rdquo;</span>.
                    </li>
                    <li>
                      <span className="font-bold">3.</span> Tap <span className="font-bold">Share</span>{' '}
                      <ShareSquareIcon /> → <span className="font-bold">Add to Home Screen</span>.
                    </li>
                  </ol>
                </>
              ) : isIosOrIpad ? (
                <ol className="grid gap-2.5 text-sm font-medium text-[#0F2439]">
                  <li>
                    <span className="font-bold">1.</span> Tap the{' '}
                    <span className="font-bold">Share</span> icon <ShareSquareIcon />{' '}
                    <span className="text-xs text-[#475569]">
                      ({isIpad ? 'top-right toolbar on iPad' : 'bottom bar on iPhone, top-right toolbar on iPad'})
                    </span>
                    .
                  </li>
                  <li>
                    <span className="font-bold">2.</span> Scroll down and tap{' '}
                    <span className="font-bold">&ldquo;Add to Home Screen&rdquo;</span>.
                  </li>
                  <li>
                    <span className="font-bold">3.</span> Tap{' '}
                    <span className="font-bold">&ldquo;Add&rdquo;</span> in the top-right corner, then launch{' '}
                    <span className="font-bold">LAMT Live</span> from your Home Screen.
                  </li>
                </ol>
              ) : (
                <ol className="grid gap-2.5 text-sm font-medium text-[#0F2439]">
                  <li>
                    <span className="font-bold">1.</span> Tap the browser menu (
                    <span className="font-bold">⋮</span>) in the top-right corner.
                  </li>
                  <li>
                    <span className="font-bold">2.</span> Tap{' '}
                    <span className="font-bold">&ldquo;Install app&rdquo;</span> or{' '}
                    <span className="font-bold">&ldquo;Add to Home screen&rdquo;</span>.
                  </li>
                  <li>
                    <span className="font-bold">3.</span> Tap{' '}
                    <span className="font-bold">&ldquo;Install&rdquo;</span> to add LAMT Live to your app drawer and home screen.
                  </li>
                </ol>
              )}

              <Link
                href="/live"
                onClick={closeInstallModal}
                className="mt-1 block w-full rounded-none bg-[#FFD100] px-4 py-3 text-center text-sm font-bold text-[#0F2439] transition-opacity hover:opacity-90"
              >
                Open Countdown Page (/live)
              </Link>
            </div>
          </div>
        </div>
      )}
    </InstallContext.Provider>
  );
}
