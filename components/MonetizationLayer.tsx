import React, { memo, useEffect } from 'react';
import { ADSTERRA_CONFIG } from '../config/adsterraConfig';
import { PopunderManager } from '../utils/popunderManager';

interface MonetizationLayerProps {
  isPlayerActive?: boolean;
}

/**
 * Global Adsterra Social Bar + Popunder Monetization Layer
 * Injects Social Bar and Popunder scripts once cleanly without blocking React navigation.
 */
export const MonetizationLayer: React.FC<MonetizationLayerProps> = memo(({ isPlayerActive = false }) => {
  useEffect(() => {
    PopunderManager.initGlobalListener(
      () => false,
      () => document.body.classList.contains('player-active')
    );
  }, []);

  // Load Adsterra Social Bar (High-CPM floating widget)
  useEffect(() => {
    const socialUrl = ADSTERRA_CONFIG.socialBarScriptUrl;
    if (!socialUrl || typeof document === 'undefined') return;
    if (document.getElementById('mooflix-adsterra-socialbar')) return;

    const script = document.createElement('script');
    script.id = 'mooflix-adsterra-socialbar';
    script.type = 'text/javascript';
    script.async = true;
    script.setAttribute('data-cfasync', 'false');
    script.src = socialUrl;
    document.body.appendChild(script);
  }, []);

  // Load Adsterra Popunder script
  useEffect(() => {
    const popUrl = ADSTERRA_CONFIG.popunderScriptUrl;
    if (!popUrl || typeof document === 'undefined') return;
    if (document.getElementById('mooflix-adsterra-popunder')) return;

    const script = document.createElement('script');
    script.id = 'mooflix-adsterra-popunder';
    script.type = 'text/javascript';
    script.async = true;
    script.setAttribute('data-cfasync', 'false');
    script.src = popUrl;
    document.body.appendChild(script);
  }, []);

  // Keep player active state synced so popunder fallback pauses while user taps player controls
  useEffect(() => {
    if (isPlayerActive) {
      document.body.classList.add('player-active');
    }
  }, [isPlayerActive]);

  return null;
});

export default MonetizationLayer;
