'use client';

import { useEffect, useRef, useState } from 'react';

export default function CopyEmailLine({ email = 'info@lamt.net' }: { email?: string }) {
  const [copied, setCopied] = useState(false);
  const timerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (timerRef.current !== null) window.clearTimeout(timerRef.current);
    };
  }, []);

  async function handleCopy() {
    let ok = false;
    try {
      await navigator.clipboard.writeText(email);
      ok = true;
    } catch {
      try {
        const el = document.createElement('textarea');
        el.value = email;
        el.setAttribute('readonly', '');
        el.style.position = 'fixed';
        el.style.opacity = '0';
        document.body.appendChild(el);
        el.select();
        ok = document.execCommand('copy');
        document.body.removeChild(el);
      } catch {
        ok = false;
      }
    }
    if (!ok) return;
    setCopied(true);
    if (timerRef.current !== null) window.clearTimeout(timerRef.current);
    timerRef.current = window.setTimeout(() => setCopied(false), 2000);
  }

  return (
    <p className="mt-3 text-sm text-[var(--color-text-muted)]">
      Email:{' '}
      <button
        type="button"
        onClick={handleCopy}
        title="Copy email address"
        className="font-bold text-[var(--color-text-secondary)] underline decoration-[var(--color-divider)] underline-offset-4 transition-colors hover:text-[var(--color-text)] hover:decoration-[var(--ucla-gold)]"
      >
        {email}
      </button>
      {copied && (
        <span
          role="status"
          aria-live="polite"
          className="ml-2 font-extrabold text-[var(--ucla-blue)] dark:text-[var(--ucla-gold)]"
        >
          Copied!
        </span>
      )}
    </p>
  );
}
