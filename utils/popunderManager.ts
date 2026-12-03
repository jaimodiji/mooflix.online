import { MONETAG_CONFIG } from '../config/adsterraConfig';
import { triggerSmartlink } from './smartlink';

const POPUNDER_LAST_TS_KEY = 'mooflix_monetag_pop_ts';

/**
 * Monetag Direct-Link Cooldown Helper
 * Popunders on normal page clicks are handled natively by Monetag Tag (zone 12408961).
 */
export class PopunderManager {
  public static canTrigger(): boolean {
    if (typeof window === 'undefined') return false;
    if (document.body.classList.contains('player-active')) return false;
    if (!MONETAG_CONFIG.directLinkUrl) return false;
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
    } catch {}
    return triggerSmartlink();
  }

  public static initGlobalListener(
    _getIsDisabled?: () => boolean,
    _getIsPlayerActive?: () => boolean
  ) {
    // Intentionally disabled: Monetag Tag script (zone 12408961) handles popunders natively.
    // Attaching a second global click window.open() listener conflicts with Monetag Tag and stalls ads.
  }
}
