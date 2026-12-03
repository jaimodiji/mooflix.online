import React, { memo, useEffect } from 'react';
import { MONETAG_CONFIG } from '../config/adsterraConfig';

interface MonetizationLayerProps {
  isPlayerActive?: boolean;
}

/**
 * Global Monetag Monetization Layer
 * Injects the Monetag Tag script (zone 12408961) cleanly without competing global click hijackers.
 */
export const MonetizationLayer: React.FC<MonetizationLayerProps> = memo(({ isPlayerActive = false }) => {
  // Load Monetag Tag Script once
  useEffect(() => {
    const tagUrl = MONETAG_CONFIG.tagScriptUrl;
    const zoneId = MONETAG_CONFIG.tagZoneId;
    if (!tagUrl || !zoneId || typeof document === 'undefined') return;
    if (document.getElementById('mooflix-monetag-tag')) return;

    const target = [document.documentElement, document.body].filter(Boolean).pop();
    if (!target) return;

    const script = document.createElement('script');
    script.id = 'mooflix-monetag-tag';
    script.async = true;
    script.dataset.zone = zoneId;
    script.src = tagUrl;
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
