/**
 * MooFlix Adsterra Monetization Config
 * ------------------------------------
 * Active Adsterra units:
 * 1) Adsterra Tag Script (https://aarems.org/1/355d35dabc4ec20534e20fe7e93cdcb8)
 * 2) Adsterra Social Bar / Script (https://bancadeltempoidea.org/14/b589b55659a739361c52a6816d941741)
 * 3) Adsterra Native Banner (https://bancadeltempoidea.org/21/5447c81c3724d5063cece1b0ce181113)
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
  nativeScriptUrl:
    readEnv('VITE_ADSTERRA_NATIVE_URL') ||
    'https://bancadeltempoidea.org/21/5447c81c3724d5063cece1b0ce181113',
  nativeContainerId:
    readEnv('VITE_ADSTERRA_NATIVE_CONTAINER_ID') ||
    'container-5447c81c3724d5063cece1b0ce181113',
  socialBarScriptUrl:
    readEnv('VITE_ADSTERRA_SOCIAL_URL') ||
    'https://bancadeltempoidea.org/14/b589b55659a739361c52a6816d941741',
  popunderScriptUrl:
    readEnv('VITE_ADSTERRA_POPUNDER_URL') ||
    'https://aarems.org/1/355d35dabc4ec20534e20fe7e93cdcb8',
  directLinkUrl: '',
  autoRefreshSeconds: 0,
  smartlinkCooldownMs: 90 * 1000,
  popunderCooldownMs: 120 * 1000,
};

export const getBannerScriptUrl = (_zoneKey: string, _explicitUrl?: string): string => '';

export const hasAnyAdsterraUnitConfigured = (): boolean =>
  Boolean(
    ADSTERRA_CONFIG.popunderScriptUrl ||
      ADSTERRA_CONFIG.socialBarScriptUrl ||
      ADSTERRA_CONFIG.nativeScriptUrl
  );
