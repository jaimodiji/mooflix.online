import { MONETAG_CONFIG } from '../config/adsterraConfig';

const POPUNDER_LAST_TS_KEY = 'mooflix_monetag_pop_ts';

/**
 * Monetag Direct-Link Cooldown Manager
 * Fires responsibly during normal browsing interactions and pauses while active video players are open.
 */
export class PopunderManager {
  private static listenerAttached = false;

  public static canTrigger(): boolean {
    if (typeof window === 'undefined') return false;
    if (document.body.classList.contains('player-active')) return false;
    const targetUrl = MONETAG_CONFIG.directLinkUrl;
    if (!targetUrl) return false;
    try {
      const last = Number(sessionStorage.getItem(POPUNDER_LAST_TS_KEY) || '0');
      return Date.now() - last >= MONETAG_CONFIG.popunderCooldownMs;
    } catch {
      return false;
    }
  }

  public static trigger(): boolean {
    if (!PopunderManager.canTrigger()) return false;
    try {
      sessionStorage.setItem(POPUNDER_LAST_TS_KEY, String(Date.now()));
      const win = window.open(MONETAG_CONFIG.directLinkUrl, '_blank', 'noopener,noreferrer');
      if (win) {
        try {
          window.focus();
        } catch {}
        return true;
      }
    } catch {}
    return false;
  }

  public static initGlobalListener(
    getIsDisabled?: () => boolean,
    getIsPlayerActive?: () => boolean
  ) {
    if (typeof window === 'undefined' || PopunderManager.listenerAttached) return;
    PopunderManager.listenerAttached = true;

    const handleInteraction = (e: MouseEvent) => {
      try {
        if (getIsDisabled?.() || getIsPlayerActive?.()) return;
        if (document.body.classList.contains('player-active')) return;
        const target = e.target as HTMLElement | null;
        if (!target) return;

        // Avoid interfering with input fields, search bars, or video controls
        if (
          target.closest('input, textarea, select, [data-no-popunder="true"]') ||
          target.closest('.video-player-container')
        ) {
          return;
        }

        if (MONETAG_CONFIG.directLinkUrl) {
          PopunderManager.trigger();
        }
      } catch {}
    };

    document.addEventListener('click', handleInteraction, { passive: true, capture: false });
  }
}
