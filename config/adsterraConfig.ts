/**
 * MooFlix Monetag Monetization Config
 * -----------------------------------
 * All legacy Adsterra units removed.
 * Active Monetag units:
 * 1) Monetag Tag Script (zone 12408961 -> https://al5sm.com/tag.min.js)
 * 2) Monetag Direct Link (https://uplcm.com/4/12408966)
 */

const readEnv = (key: string): string => {
  try {
    const val = (import.meta as any)?.env?.[key];
    return typeof val === 'string' ? val.trim() : '';
  } catch {
    return '';
  }
};

export const MONETAG_CONFIG = {
  tagZoneId: readEnv('VITE_MONETAG_ZONE_ID') || '12408961',
  tagScriptUrl: readEnv('VITE_MONETAG_TAG_URL') || 'https://al5sm.com/tag.min.js',
  directLinkUrl: readEnv('VITE_MONETAG_DIRECT_LINK') || 'https://uplcm.com/4/12408966',
  smartlinkCooldownMs: 90 * 1000,
  popunderCooldownMs: 120 * 1000,
};

// Backward-compatible export with all Adsterra ad units disabled
export const ADSTERRA_CONFIG = {
  invokeHost: '',
  banner728x90Key: '',
  banner320x50Key: '',
  banner300x250Key: '',
  banner468x60Key: '',
  banner728x90ScriptUrl: '',
  banner320x50ScriptUrl: '',
  banner300x250ScriptUrl: '',
  banner468x60ScriptUrl: '',
  nativeScriptUrl: '',
  nativeContainerId: '',
  socialBarScriptUrl: '',
  popunderScriptUrl: '',
  directLinkUrl: MONETAG_CONFIG.directLinkUrl,
  autoRefreshSeconds: 0,
  smartlinkCooldownMs: MONETAG_CONFIG.smartlinkCooldownMs,
  popunderCooldownMs: MONETAG_CONFIG.popunderCooldownMs,
};

export const getBannerScriptUrl = (_zoneKey: string, _explicitUrl?: string): string => '';

export const hasAnyAdsterraUnitConfigured = (): boolean => false;
