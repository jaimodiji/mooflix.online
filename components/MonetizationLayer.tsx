import React, { memo, useEffect } from 'react';

interface MonetizationLayerProps {
  isPlayerActive?: boolean;
}

/**
 * Ad injection has been removed. Keeps body/documentElement player-active class synced cleanly.
 */
export const MonetizationLayer: React.FC<MonetizationLayerProps> = memo(({ isPlayerActive = false }) => {
  useEffect(() => {
    if (typeof document === 'undefined') return;
    if (isPlayerActive) {
      document.body.classList.add('player-active');
      document.documentElement.classList.add('player-active-root');
      return () => {
        document.body.classList.remove('player-active');
        document.documentElement.classList.remove('player-active-root');
      };
    }

    document.body.classList.remove('player-active');
    document.documentElement.classList.remove('player-active-root');
  }, [isPlayerActive]);

  return null;
});

export default MonetizationLayer;
