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
  const targetUrl = ADSTERRA_CONFIG.directLinkUrl;
  try {
    sessionStorage.setItem(SMARTLINK_LAST_TS_KEY, String(Date.now()));
    const link = document.createElement('a');
    link.href = targetUrl;
    link.target = '_blank';
    link.rel = 'noopener noreferrer';
    link.style.display = 'none';
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    return true;
  } catch {
    try {
      window.open(targetUrl, '_blank', 'noopener,noreferrer');
      return true;
    } catch {
      return false;
    }
  }
};
