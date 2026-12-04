import React, { memo, useEffect } from 'react';
import { ADSTERRA_CONFIG } from '../config/adsterraConfig';

interface MonetizationLayerProps {
  isPlayerActive?: boolean;
}

/**
 * Global Adsterra Monetization Layer
 * Injects configured Adsterra global scripts cleanly with data-cfasync="false".
 */
const isDirectPlayerRoute = (): boolean => {
  if (typeof window === 'undefined') return false;
  const path = window.location.pathname.toLowerCase();
  return /^\/(watch|play|sport\/play|sports\/play|embed)(\/|$)/.test(path);
};

export const MonetizationLayer: React.FC<MonetizationLayerProps> = memo(({ isPlayerActive = false }) => {
  // Keep player active state synced cleanly and block popunders while player is open
  useEffect(() => {
    if (typeof document === 'undefined' || typeof window === 'undefined') return;
    if (isPlayerActive) {
      document.body.classList.add('player-active');
      document.documentElement.classList.add('player-active-root');

      const origOpen = window.open;
      try {
        window.open = (() => ({
          close: () => {},
          closed: true,
          focus: () => {},
          blur: () => {},
          postMessage: () => {},
          location: { href: 'about:blank' },
        })) as any;
      } catch {}

      const handleClickShield = (e: Event) => {
        const target = e.target as HTMLElement | null;
        if (!target) return;
        const anchor = target.closest?.('a');
        if (anchor && !anchor.closest('[data-mooflix-player="true"]')) {
          e.preventDefault();
          e.stopPropagation();
        }
      };

      document.addEventListener('click', handleClickShield, true);
      document.addEventListener('auxclick', handleClickShield, true);

      return () => {
        document.body.classList.remove('player-active');
        document.documentElement.classList.remove('player-active-root');
        document.removeEventListener('click', handleClickShield, true);
        document.removeEventListener('auxclick', handleClickShield, true);
        try {
          window.open = origOpen;
        } catch {}
      };
    }

    document.body.classList.remove('player-active');
    document.documentElement.classList.remove('player-active-root');
  }, [isPlayerActive]);

  // Load global Adsterra scripts once outside player sessions
  useEffect(() => {
    if (typeof document === 'undefined' || isPlayerActive || isDirectPlayerRoute()) return;

    const injectAds = () => {
      if (document.body.classList.contains('player-active') || isDirectPlayerRoute()) return;
      const target = [document.head, document.documentElement, document.body].filter(Boolean)[0];
      if (!target) return;

      const scriptsToInject = [
        { id: 'mooflix-adsterra-script', src: ADSTERRA_CONFIG.popunderScriptUrl },
        { id: 'mooflix-adsterra-social-script', src: ADSTERRA_CONFIG.socialBarScriptUrl },
      ];

      scriptsToInject.forEach(({ id, src }) => {
        if (!src || document.getElementById(id)) return;
        const script = document.createElement('script');
        script.id = id;
        script.async = true;
        script.setAttribute('data-cfasync', 'false');
        script.src = src;
        target.appendChild(script);
      });
    };

    const timer = window.setTimeout(injectAds, 1200);
    return () => window.clearTimeout(timer);
  }, [isPlayerActive]);

  return null;
});

export default MonetizationLayer;
