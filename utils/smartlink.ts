import { ADSTERRA_CONFIG } from '../config/adsterraConfig';

const SMARTLINK_LAST_TS_KEY = 'mooflix_adsterra_smartlink_ts';

export const SMARTLINK_URL = ADSTERRA_CONFIG.directLinkUrl;

export const canTriggerSmartlink = (): boolean => {
  if (typeof window === 'undefined' || !ADSTERRA_CONFIG.directLinkUrl) return false;
  try {
    const last = Number(sessionStorage.getItem(SMARTLINK_LAST_TS_KEY) || '0');
    return Date.now() - last >= ADSTERRA_CONFIG.smartlinkCooldownMs;
  } catch {
    return true;
  }
};

export const triggerSmartlink = (): boolean => {
  if (!canTriggerSmartlink()) return false;
  try {
    sessionStorage.setItem(SMARTLINK_LAST_TS_KEY, String(Date.now()));
    const win = window.open(ADSTERRA_CONFIG.directLinkUrl, '_blank', 'noopener,noreferrer');
    if (win) {
      try {
        window.focus();
      } catch {}
      return true;
    }
  } catch {}
  return false;
};
