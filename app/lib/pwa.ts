'use client';

import { useEffect, useState } from 'react';

export {
  useInstallPlatform,
  type BeforeInstallPromptEvent,
  type InstallPlatformState,
} from '../components/InstallProvider';

export function detectPwaApp(pathname: string): boolean {
  if (typeof window === 'undefined') return false;
  const onPwaRoute = pathname.startsWith('/live') || pathname.startsWith('/admin');
  if (!onPwaRoute) return false;
  const isStandalone =
    window.matchMedia('(display-mode: standalone)').matches ||
    Boolean((navigator as { standalone?: boolean }).standalone);
  const params = new URLSearchParams(window.location.search);
  const fromPwaStart = params.get('source') === 'pwa';
  const fromAppFlag = document.documentElement.dataset.lamtPwa === '1';
  return isStandalone || fromPwaStart || fromAppFlag;
}

export function useIsPwaApp(pathname: string): boolean {
  const [isPwa, setIsPwa] = useState(false);

  useEffect(() => {
    const sync = () => setIsPwa(detectPwaApp(pathname));
    const raf = window.requestAnimationFrame(sync);

    const mq = window.matchMedia('(display-mode: standalone)');
    const onMqChange = () => sync();
    mq.addEventListener?.('change', onMqChange);
    window.addEventListener('lamt:pwa-mode', sync);

    return () => {
      window.cancelAnimationFrame(raf);
      mq.removeEventListener?.('change', onMqChange);
      window.removeEventListener('lamt:pwa-mode', sync);
    };
  }, [pathname]);

  return isPwa;
}
