/**
 * MooFlix High-RPM Adsterra Monetization Config
 * ---------------------------------------------
 * Supports BOTH:
 * 1) Direct Adsterra publisher keys & anti-adblock script URLs (pre-configured below)
 * 2) Cloudflare Pages / Vite Environment Variables (VITE_ADSTERRA_*) overrides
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
  // Base host for Adsterra banner scripts (supports custom anti-adblock host e.g. https://bancadeltempoidea.org/22)
  invokeHost: readEnv('VITE_ADSTERRA_INVOKE_HOST') || 'https://bancadeltempoidea.org/22',

  // Display Banners (32-char zone keys)
  banner728x90Key: readEnv('VITE_ADSTERRA_BANNER_728X90') || '034266679b7d9d106f41c56955b61178',
  banner320x50Key: readEnv('VITE_ADSTERRA_BANNER_320X50') || '109df7c590a6fd934996832c1b58f122',
  banner300x250Key: readEnv('VITE_ADSTERRA_BANNER_300X250') || '7b131ab1d3d63780b41c80dd77692533',
  banner468x60Key: readEnv('VITE_ADSTERRA_BANNER_468X60') || 'a2e5d699ab9544fad593425d898b3bf9',

  // Explicit per-unit banner script URLs (fallback cleanly to invokeHost pattern)
  banner728x90ScriptUrl:
    readEnv('VITE_ADSTERRA_BANNER_728X90_URL') ||
    'https://bancadeltempoidea.org/22/034266679b7d9d106f41c56955b61178',
  banner320x50ScriptUrl:
    readEnv('VITE_ADSTERRA_BANNER_320X50_URL') ||
    'https://bancadeltempoidea.org/22/109df7c590a6fd934996832c1b58f122',
  banner300x250ScriptUrl:
    readEnv('VITE_ADSTERRA_BANNER_300X250_URL') ||
    'https://bancadeltempoidea.org/22/7b131ab1d3d63780b41c80dd77692533',
  banner468x60ScriptUrl:
    readEnv('VITE_ADSTERRA_BANNER_468X60_URL') ||
    'https://bancadeltempoidea.org/22/a2e5d699ab9544fad593425d898b3bf9',

  // Native Banner (script src URL + container ID)
  nativeScriptUrl:
    readEnv('VITE_ADSTERRA_NATIVE_SCRIPT_URL') ||
    'https://bancadeltempoidea.org/21/5447c81c3724d5063cece1b0ce181113',
  nativeContainerId:
    readEnv('VITE_ADSTERRA_NATIVE_CONTAINER_ID') ||
    'container-5447c81c3724d5063cece1b0ce181113',

  // Social Bar (High-CPM Floating Overlay)
  socialBarScriptUrl:
    readEnv('VITE_ADSTERRA_SOCIAL_BAR_URL') ||
    'https://bancadeltempoidea.org/14/b589b55659a739361c52a6816d941741',

  // Popunder (Highest RPM for Movies & Live Sports)
  popunderScriptUrl:
    readEnv('VITE_ADSTERRA_POPUNDER_URL') ||
    'https://aarems.org/1/355d35dabc4ec20534e20fe7e93cdcb8',

  // Direct Link / Smartlink URL (extra RPM on Download / Match / Stream CTA)
  directLinkUrl:
    readEnv('VITE_ADSTERRA_DIRECT_LINK') ||
    'https://araplhn.org/4/61b794de77f1924867615eebe54bb93b',

  // Smart monetization controls (high viewability & repeat RPM without hurting player UX)
  autoRefreshSeconds: 45,
  smartlinkCooldownMs: 90 * 1000,
  popunderCooldownMs: 120 * 1000,
};

export const getBannerScriptUrl = (zoneKey: string, explicitUrl?: string): string => {
  if (explicitUrl) return explicitUrl;
  const cleanHost = ADSTERRA_CONFIG.invokeHost.replace(/\/+$/, '');
  const safeKey = zoneKey.replace(/[^a-zA-Z0-9_-]/g, '');
  if (!safeKey) return '';
  // Anti-adblock custom domains use `/<zoneId>/<key>` without `/invoke.js`
  if (/\/\d+$/.test(cleanHost)) {
    return `${cleanHost}/${safeKey}`;
  }
  return `${cleanHost}/${safeKey}/invoke.js`;
};

export const hasAnyAdsterraUnitConfigured = (): boolean =>
  Boolean(
    ADSTERRA_CONFIG.banner728x90Key ||
      ADSTERRA_CONFIG.banner320x50Key ||
      ADSTERRA_CONFIG.banner300x250Key ||
      ADSTERRA_CONFIG.banner468x60Key ||
      (ADSTERRA_CONFIG.nativeScriptUrl && ADSTERRA_CONFIG.nativeContainerId) ||
      ADSTERRA_CONFIG.socialBarScriptUrl ||
      ADSTERRA_CONFIG.popunderScriptUrl ||
      ADSTERRA_CONFIG.directLinkUrl
  );
