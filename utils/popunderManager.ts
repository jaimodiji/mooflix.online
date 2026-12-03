import { ADSTERRA_CONFIG } from '../config/adsterraConfig';
import { triggerSmartlink } from './smartlink';

const POPUNDER_LAST_TS_KEY = 'mooflix_adsterra_pop_ts';

/**
 * Adsterra Direct-Link Cooldown Helper
 * Popunders on normal browsing are handled natively by the Adsterra script tag.
 */
export class PopunderManager {
  public static canTrigger(): boolean {
    if (typeof window === 'undefined') return false;
    if (document.body.classList.contains('player-active')) return false;
    if (!ADSTERRA_CONFIG.directLinkUrl) return false;
    try {
      const last = Number(sessionStorage.getItem(POPUNDER_LAST_TS_KEY) || '0');
      return Date.now() - last >= ADSTERRA_CONFIG.popunderCooldownMs;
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
    // Intentionally disabled: Adsterra tag script handles popunders natively without click hijacking.
  }
}
