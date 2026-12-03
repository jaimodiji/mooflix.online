/**
 * MooFlix Adsterra Monetization Config
 * ------------------------------------
 * Active Adsterra units:
 * 1) Adsterra Tag Script (https://aarems.org/1/355d35dabc4ec20534e20fe7e93cdcb8)
 * 2) Adsterra Direct Link (https://directyp.org/4/aa306f0abb04169d0969bfefd34b980b)
 */

const readEnv = (key: string): string => {
  try {
    const val = (import.meta as any)?.env?.[key];
    return typeof val === 'string' ? val.trim() : '';
  } catch {
    return '';
  }
};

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
  popunderScriptUrl:
    readEnv('VITE_ADSTERRA_POPUNDER_URL') ||
    'https://aarems.org/1/355d35dabc4ec20534e20fe7e93cdcb8',
  directLinkUrl:
    readEnv('VITE_ADSTERRA_DIRECT_LINK') ||
    'https://directyp.org/4/aa306f0abb04169d0969bfefd34b980b',
  autoRefreshSeconds: 0,
  smartlinkCooldownMs: 90 * 1000,
  popunderCooldownMs: 120 * 1000,
};

export const getBannerScriptUrl = (_zoneKey: string, _explicitUrl?: string): string => '';

export const hasAnyAdsterraUnitConfigured = (): boolean =>
  Boolean(ADSTERRA_CONFIG.popunderScriptUrl || ADSTERRA_CONFIG.directLinkUrl);
