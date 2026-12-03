import React, { memo, useEffect } from 'react';
import { ADSTERRA_CONFIG } from '../config/adsterraConfig';

interface MonetizationLayerProps {
  isPlayerActive?: boolean;
}

/**
 * Global Adsterra Monetization Layer
 * Injects the Adsterra script (https://aarems.org/1/355d35dabc4ec20534e20fe7e93cdcb8) cleanly.
 */
export const MonetizationLayer: React.FC<MonetizationLayerProps> = memo(({ isPlayerActive = false }) => {
  // Load Adsterra Script once
  useEffect(() => {
    const scriptUrl = ADSTERRA_CONFIG.popunderScriptUrl;
    if (!scriptUrl || typeof document === 'undefined') return;
    if (document.getElementById('mooflix-adsterra-script')) return;

    const target = [document.head, document.documentElement, document.body].filter(Boolean)[0];
    if (!target) return;

    const script = document.createElement('script');
    script.id = 'mooflix-adsterra-script';
    script.setAttribute('data-cfasync', 'false');
    script.src = scriptUrl;
    target.appendChild(script);
  }, []);

  // Keep player active state synced cleanly
  useEffect(() => {
    if (typeof document === 'undefined') return;
    if (isPlayerActive) {
      document.body.classList.add('player-active');
    } else {
      document.body.classList.remove('player-active');
    }
  }, [isPlayerActive]);

  return null;
});

export default MonetizationLayer;
