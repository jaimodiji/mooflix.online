/**
 * MooFlix Ad Configuration (Disabled)
 * All ad units and external ad scripts have been removed.
 */

const envSmartlinkUrl =
  typeof import.meta !== 'undefined' && (import.meta as any).env?.VITE_SMARTLINK_URL
    ? String((import.meta as any).env.VITE_SMARTLINK_URL).trim()
    : '';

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
  directLinkUrl: envSmartlinkUrl || 'https://directyp.org/4/aa306f0abb04169d0969bfefd34b980b',
  autoRefreshSeconds: 0,
  smartlinkCooldownMs: 5 * 60 * 60 * 1000,
  popunderCooldownMs: 0,
};

export const getBannerScriptUrl = (_zoneKey: string, _explicitUrl?: string): string => '';

export const hasAnyAdsterraUnitConfigured = (): boolean => false;
