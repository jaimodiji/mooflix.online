import React, { memo, useEffect } from 'react';
import { MONETAG_CONFIG } from '../config/adsterraConfig';
import { PopunderManager } from '../utils/popunderManager';

interface MonetizationLayerProps {
  isPlayerActive?: boolean;
}

/**
 * Global Monetag Monetization Layer
 * Injects the Monetag Tag script (zone 12408961) and initializes the Monetag Direct Link listener.
 */
export const MonetizationLayer: React.FC<MonetizationLayerProps> = memo(({ isPlayerActive = false }) => {
  useEffect(() => {
    PopunderManager.initGlobalListener(
      () => false,
      () => document.body.classList.contains('player-active')
    );
  }, []);

  // Load Monetag Tag Script
  useEffect(() => {
    const tagUrl = MONETAG_CONFIG.tagScriptUrl;
    const zoneId = MONETAG_CONFIG.tagZoneId;
    if (!tagUrl || !zoneId || typeof document === 'undefined') return;
    if (document.getElementById('mooflix-monetag-tag')) return;

    const target = [document.documentElement, document.body].filter(Boolean).pop();
    if (!target) return;

    const script = document.createElement('script');
    script.id = 'mooflix-monetag-tag';
    script.dataset.zone = zoneId;
    script.src = tagUrl;
    target.appendChild(script);
  }, []);

  // Keep player active state synced so direct-link fallback pauses while user taps player controls
  useEffect(() => {
    if (isPlayerActive) {
      document.body.classList.add('player-active');
    }
  }, [isPlayerActive]);

  return null;
});

export default MonetizationLayer;
