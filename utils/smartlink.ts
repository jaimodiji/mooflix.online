import { ADSTERRA_CONFIG } from '../config/adsterraConfig';

export const SMARTLINK_URL = 'https://directyp.org/4/aa306f0abb04169d0969bfefd34b980b';
export const FIVE_HOURS_MS = 5 * 60 * 60 * 1000;

const AD_FREE_UNTIL_KEY = 'mooflix_ad_free_until';
const POPUP_DISMISSED_AT_KEY = 'mooflix_ad_free_popup_dismissed_at';
const POPUP_SESSION_KEY = 'mooflix_ad_free_popup_session_shown';
const DISMISS_SNOOZE_MS = 30 * 60 * 1000;

export const getSafeSmartlinkUrl = (): string => {
  const raw = (ADSTERRA_CONFIG.directLinkUrl || SMARTLINK_URL || '').trim();
  if (!raw) return '';
  try {
    const parsed = new URL(raw);
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
      return parsed.toString();
    }
  } catch {
    return '';
  }
  return '';
};

export const getAdFreeUntilMs = (): number => {
  if (typeof window === 'undefined') return 0;
  try {
    const raw = localStorage.getItem(AD_FREE_UNTIL_KEY);
    if (!raw) return 0;
    const until = Number(raw);
    if (!Number.isFinite(until) || until <= Date.now()) {
      localStorage.removeItem(AD_FREE_UNTIL_KEY);
      return 0;
    }
    return until;
  } catch {
    return 0;
  }
};

export const isAdFreeActive = (): boolean => getAdFreeUntilMs() > Date.now();

export const getRemainingAdFreeMs = (): number => {
  const until = getAdFreeUntilMs();
  return until > Date.now() ? until - Date.now() : 0;
};

export const grantFiveHourAdFreePass = (): number => {
  const until = Date.now() + FIVE_HOURS_MS;
  if (typeof window !== 'undefined') {
    try {
      localStorage.setItem(AD_FREE_UNTIL_KEY, String(until));
      sessionStorage.setItem(POPUP_SESSION_KEY, 'true');
      window.dispatchEvent(new CustomEvent('mooflix:adfree-updated', { detail: { until } }));
    } catch {
      // Ignore storage errors in private mode
    }
  }
  return until;
};

export const dismissAdFreePopup = (): void => {
  if (typeof window === 'undefined') return;
  try {
    localStorage.setItem(POPUP_DISMISSED_AT_KEY, String(Date.now()));
    sessionStorage.setItem(POPUP_SESSION_KEY, 'true');
  } catch {
    // Ignore storage errors in private mode
  }
};

export const shouldAutoShowAdFreePopup = (): boolean => {
  if (typeof window === 'undefined') return false;
  if (isAdFreeActive()) return false;
  try {
    if (sessionStorage.getItem(POPUP_SESSION_KEY) === 'true') {
      return false;
    }
    const dismissedRaw = localStorage.getItem(POPUP_DISMISSED_AT_KEY);
    if (dismissedRaw) {
      const elapsed = Date.now() - Number(dismissedRaw);
      if (Number.isFinite(elapsed) && elapsed >= 0 && elapsed < DISMISS_SNOOZE_MS) {
        return false;
      }
    }
    return true;
  } catch {
    return false;
  }
};

export const markAdFreePopupShownInSession = (): void => {
  if (typeof window === 'undefined') return;
  try {
    sessionStorage.setItem(POPUP_SESSION_KEY, 'true');
  } catch {
    // Ignore storage errors
  }
};

export const formatRemainingDuration = (ms: number): string => {
  const totalSeconds = Math.max(0, Math.floor(ms / 1000));
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;
  return [hours, minutes, seconds].map((n) => String(n).padStart(2, '0')).join(':');
};

export const canTriggerSmartlink = (): boolean => Boolean(getSafeSmartlinkUrl()) && !isAdFreeActive();

export const triggerSmartlink = (): boolean => false;
