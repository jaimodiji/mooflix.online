import React, { memo, useEffect, useRef, useState } from 'react';
import { X } from 'lucide-react';
import { ADSTERRA_CONFIG, getBannerScriptUrl } from '../config/adsterraConfig';

export const AD_KEYS = {
  DESKTOP_LEADERBOARD_728x90: ADSTERRA_CONFIG.banner728x90Key,
  MOBILE_BANNER_320x50: ADSTERRA_CONFIG.banner320x50Key,
  NATIVE_RECTANGLE_300x250: ADSTERRA_CONFIG.banner300x250Key,
  BANNER_468x60: ADSTERRA_CONFIG.banner468x60Key,
  SMARTLINK_DIRECT: ADSTERRA_CONFIG.directLinkUrl,
};

interface AdsterraFrameUnitProps {
  zoneKey: string;
  scriptUrl?: string;
  width: number;
  height: number;
  autoRefreshSeconds?: number;
  className?: string;
}

/**
 * Isolated Adsterra atOptions Iframe Unit
 * Using srcDoc prevents global `window.atOptions` overwrite collisions across multiple banners in React SPAs
 * and enables clean visibility-aware viewability refreshes for higher eCPM.
 */
export const AdsterraFrameUnit: React.FC<AdsterraFrameUnitProps> = memo(
  ({
    zoneKey,
    scriptUrl,
    width,
    height,
    autoRefreshSeconds = ADSTERRA_CONFIG.autoRefreshSeconds,
    className = '',
  }) => {
    const wrapperRef = useRef<HTMLDivElement>(null);
    const [isVisible, setIsVisible] = useState(false);
    const [refreshTick, setRefreshTick] = useState(0);

    useEffect(() => {
      const el = wrapperRef.current;
      if (!el || !zoneKey) return;

      if (typeof IntersectionObserver === 'undefined') {
        setIsVisible(true);
        return;
      }

      const observer = new IntersectionObserver(
        (entries) => {
          entries.forEach((entry) => {
            if (entry.isIntersecting) {
              setIsVisible(true);
            }
          });
        },
        { rootMargin: '250px' }
      );

      observer.observe(el);
      return () => observer.disconnect();
    }, [zoneKey]);

    useEffect(() => {
      if (!zoneKey || !isVisible || !autoRefreshSeconds || autoRefreshSeconds <= 0) return;

      const interval = setInterval(() => {
        if (document.visibilityState === 'visible' && !document.body.classList.contains('player-active')) {
          setRefreshTick((t) => t + 1);
        }
      }, autoRefreshSeconds * 1000);

      return () => clearInterval(interval);
    }, [zoneKey, isVisible, autoRefreshSeconds]);

    if (!zoneKey) return null;

    const safeKey = zoneKey.replace(/[^a-zA-Z0-9_-]/g, '');
    const resolvedSrc = getBannerScriptUrl(safeKey, scriptUrl);
    if (!resolvedSrc) return null;

    const srcDoc = `<!DOCTYPE html>
<html>
<head>
<meta charset="utf-8" />
<base target="_blank" />
<style>
  html, body {
    margin: 0;
    padding: 0;
    width: ${width}px;
    height: ${height}px;
    overflow: hidden;
    background: transparent;
    display: flex;
    align-items: center;
    justify-content: center;
  }
</style>
</head>
<body>
<script>
  atOptions = {
    'key': '${safeKey}',
    'format': 'iframe',
    'height': ${height},
    'width': ${width},
    'params': {}
  };
</script>
<script data-cfasync="false" src="${resolvedSrc}"></script>
</body>
</html>`;

    return (
      <div
        ref={wrapperRef}
        className={`flex items-center justify-center overflow-hidden rounded-xl bg-[#0c0c12]/90 border border-white/[0.06] ${className}`}
        style={{ width: `${width}px`, maxWidth: '100%', height: `${height}px` }}
      >
        {isVisible && (
          <iframe
            key={`${safeKey}-${refreshTick}`}
            srcDoc={srcDoc}
            title={`Advertisement ${width}x${height}`}
            width={width}
            height={height}
            frameBorder={0}
            scrolling="no"
            loading="lazy"
            sandbox="allow-scripts allow-popups allow-popups-to-escape-sandbox allow-top-navigation-by-user-activation allow-same-origin"
            className="border-0 block overflow-hidden"
            style={{ width: `${width}px`, height: `${height}px`, maxWidth: '100%' }}
          />
        )}
      </div>
    );
  }
);

interface BannerAdProps {
  className?: string;
  isLightMode?: boolean;
}

/**
 * Responsive Leaderboard Banner:
 * - Desktop (md+): 728x90 Leaderboard
 * - Tablet (sm..md): 468x60 Banner
 * - Mobile (<sm): 320x50 Mobile Leaderboard
 */
export const BannerAd: React.FC<BannerAdProps> = memo(({ className = '' }) => {
  const desktopKey = ADSTERRA_CONFIG.banner728x90Key || ADSTERRA_CONFIG.banner468x60Key;
  const desktopUrl = ADSTERRA_CONFIG.banner728x90Key
    ? ADSTERRA_CONFIG.banner728x90ScriptUrl
    : ADSTERRA_CONFIG.banner468x60ScriptUrl;
  const desktopW = ADSTERRA_CONFIG.banner728x90Key ? 728 : 468;
  const desktopH = ADSTERRA_CONFIG.banner728x90Key ? 90 : 60;

  const tabletKey = ADSTERRA_CONFIG.banner468x60Key;
  const tabletUrl = ADSTERRA_CONFIG.banner468x60ScriptUrl;

  const mobileKey = ADSTERRA_CONFIG.banner320x50Key || ADSTERRA_CONFIG.banner468x60Key;
  const mobileUrl = ADSTERRA_CONFIG.banner320x50Key
    ? ADSTERRA_CONFIG.banner320x50ScriptUrl
    : ADSTERRA_CONFIG.banner468x60ScriptUrl;
  const mobileW = ADSTERRA_CONFIG.banner320x50Key ? 320 : 300;
  const mobileH = ADSTERRA_CONFIG.banner320x50Key ? 50 : 60;

  if (!desktopKey && !tabletKey && !mobileKey) return null;

  return (
    <aside
      aria-label="Advertisements"
      data-ad-banner="leaderboard"
      className={`w-full flex flex-col items-center justify-center my-4 select-none ${className}`}
    >
      <span className="text-[9px] uppercase tracking-[0.2em] text-neutral-500 font-semibold mb-1">
        Sponsored
      </span>

      {desktopKey && (
        <div className="hidden md:flex justify-center w-full">
          <AdsterraFrameUnit zoneKey={desktopKey} scriptUrl={desktopUrl} width={desktopW} height={desktopH} />
        </div>
      )}

      {tabletKey && (
        <div className="hidden sm:flex md:hidden justify-center w-full">
          <AdsterraFrameUnit zoneKey={tabletKey} scriptUrl={tabletUrl} width={468} height={60} />
        </div>
      )}

      {mobileKey && (
        <div className={`${tabletKey ? 'flex sm:hidden' : 'flex md:hidden'} justify-center w-full`}>
          <AdsterraFrameUnit zoneKey={mobileKey} scriptUrl={mobileUrl} width={mobileW} height={mobileH} />
        </div>
      )}
    </aside>
  );
});

/**
 * High-CTR 300x250 Medium Rectangle Placement
 * Renders dual 300x250 side-by-side on desktop when space permits, single 300x250 on mobile.
 */
export const NativeRectangleAd: React.FC<{ className?: string; dualOnDesktop?: boolean }> = memo(
  ({ className = '', dualOnDesktop = false }) => {
    const key300 = ADSTERRA_CONFIG.banner300x250Key;
    if (!key300) return null;

    return (
      <aside
        aria-label="Advertisements"
        data-ad-banner="mrec"
        className={`w-full flex flex-col items-center justify-center my-4 select-none ${className}`}
      >
        <span className="text-[9px] uppercase tracking-[0.2em] text-neutral-500 font-semibold mb-1.5">
          Advertisement
        </span>
        <div className="flex flex-wrap items-center justify-center gap-4 w-full">
          <AdsterraFrameUnit
            zoneKey={key300}
            scriptUrl={ADSTERRA_CONFIG.banner300x250ScriptUrl}
            width={300}
            height={250}
          />
          {dualOnDesktop && (
            <div className="hidden md:flex">
              <AdsterraFrameUnit
                zoneKey={key300}
                scriptUrl={ADSTERRA_CONFIG.banner300x250ScriptUrl}
                width={300}
                height={250}
              />
            </div>
          )}
        </div>
      </aside>
    );
  }
);

// Singleton lock so duplicate `container-*` IDs never collide when multiple Native rows appear on one page.
let activeNativeSlotToken: symbol | null = null;

/**
 * Adsterra Native Banner Grid (4x1 / 3x1 responsive native ad units)
 * Claims the primary native container slot cleanly on multi-row pages; extra rows render Dual 300x250 MREC
 * so every single ad row fills 100% with zero blank boxes.
 */
export const NativeBannerGridAd: React.FC<{ className?: string }> = memo(({ className = '' }) => {
  const containerRef = useRef<HTMLDivElement>(null);
  const slotTokenRef = useRef<symbol>(Symbol('native-slot'));
  const scriptUrl = ADSTERRA_CONFIG.nativeScriptUrl;
  const containerId = ADSTERRA_CONFIG.nativeContainerId;

  const [useNativeSlot, setUseNativeSlot] = useState<boolean>(() => {
    if (!scriptUrl || !containerId) return false;
    if (!activeNativeSlotToken) {
      activeNativeSlotToken = slotTokenRef.current;
      return true;
    }
    return false;
  });

  useEffect(() => {
    const token = slotTokenRef.current;
    if (!scriptUrl || !containerId) {
      setUseNativeSlot(false);
      return;
    }

    if (!activeNativeSlotToken) {
      activeNativeSlotToken = token;
      setUseNativeSlot(true);
    }

    return () => {
      if (activeNativeSlotToken === token) {
        activeNativeSlotToken = null;
      }
    };
  }, [scriptUrl, containerId]);

  useEffect(() => {
    if (!useNativeSlot || !scriptUrl || !containerId || !containerRef.current) return;

    const hostEl = containerRef.current;
    hostEl.innerHTML = '';

    const nativeTarget = document.createElement('div');
    nativeTarget.id = containerId;
    hostEl.appendChild(nativeTarget);

    const script = document.createElement('script');
    script.async = true;
    script.setAttribute('fetchpriority', 'high');
    script.setAttribute('data-cfasync', 'false');
    script.src = scriptUrl;
    hostEl.appendChild(script);

    return () => {
      try {
        hostEl.innerHTML = '';
      } catch {}
    };
  }, [useNativeSlot, scriptUrl, containerId]);

  if (!useNativeSlot || !scriptUrl || !containerId) {
    if (ADSTERRA_CONFIG.banner300x250Key) {
      return <NativeRectangleAd className={className} dualOnDesktop />;
    }
    return <BannerAd className={className} />;
  }

  return (
    <section
      aria-label="Sponsored Recommendations"
      data-ad-banner="native-grid"
      className={`w-full my-6 rounded-2xl bg-[#0c0c12]/80 border border-white/[0.08] p-3 sm:p-4 select-none ${className}`}
    >
      <div className="flex items-center justify-between mb-2">
        <span className="text-[10px] uppercase tracking-[0.18em] text-neutral-500 font-bold">
          Sponsored Picks
        </span>
      </div>
      <div ref={containerRef} className="w-full min-h-[120px] flex items-center justify-center overflow-hidden" />
    </section>
  );
});

/**
 * Sticky Bottom High-Viewability Banner (Dismissible per session)
 * Sits cleanly above mobile BottomNav (bottom-[64px]) and docked bottom on desktop.
 */
export const StickyBottomAd: React.FC = memo(() => {
  const [dismissed, setDismissed] = useState(false);

  const mobileKey = ADSTERRA_CONFIG.banner320x50Key;
  const tabletKey = ADSTERRA_CONFIG.banner468x60Key;
  const desktopKey = ADSTERRA_CONFIG.banner728x90Key || ADSTERRA_CONFIG.banner468x60Key;
  const desktopUrl = ADSTERRA_CONFIG.banner728x90Key
    ? ADSTERRA_CONFIG.banner728x90ScriptUrl
    : ADSTERRA_CONFIG.banner468x60ScriptUrl;
  const desktopW = ADSTERRA_CONFIG.banner728x90Key ? 728 : 468;
  const desktopH = ADSTERRA_CONFIG.banner728x90Key ? 90 : 60;

  if (dismissed || (!mobileKey && !tabletKey && !desktopKey)) return null;

  return (
    <aside
      aria-label="Sponsored Bottom Ad"
      data-ad-banner="sticky-bottom"
      className="fixed bottom-[64px] lg:bottom-0 left-0 right-0 z-[120] flex items-center justify-center pointer-events-none px-2 pb-1"
    >
      <div className="relative pointer-events-auto flex items-center justify-center rounded-xl bg-[#09090e]/95 backdrop-blur-md border border-white/10 shadow-[0_-4px_24px_rgba(0,0,0,0.85)] px-1.5 py-1">
        <button
          type="button"
          onClick={() => setDismissed(true)}
          aria-label="Dismiss advertisement"
          className="absolute -top-2.5 -right-2.5 w-5 h-5 rounded-full bg-[#1a1a24] hover:bg-red-600 text-neutral-300 hover:text-white border border-white/20 flex items-center justify-center shadow-md cursor-pointer z-10"
        >
          <X size={11} />
        </button>

        {desktopKey && (
          <div className="hidden md:flex">
            <AdsterraFrameUnit zoneKey={desktopKey} scriptUrl={desktopUrl} width={desktopW} height={desktopH} />
          </div>
        )}

        {tabletKey && (
          <div className="hidden sm:flex md:hidden">
            <AdsterraFrameUnit
              zoneKey={tabletKey}
              scriptUrl={ADSTERRA_CONFIG.banner468x60ScriptUrl}
              width={468}
              height={60}
            />
          </div>
        )}

        {mobileKey && (
          <div className={`${tabletKey ? 'flex sm:hidden' : 'flex md:hidden'}`}>
            <AdsterraFrameUnit
              zoneKey={mobileKey}
              scriptUrl={ADSTERRA_CONFIG.banner320x50ScriptUrl}
              width={320}
              height={50}
            />
          </div>
        )}
      </div>
    </aside>
  );
});

export const MovieCardAd: React.FC<{ className?: string }> = NativeRectangleAd;
export const NativeAdCard: React.FC<{ className?: string; isLightMode?: boolean }> = NativeRectangleAd;
export const Square1x1Ad: React.FC<{ className?: string }> = NativeRectangleAd;
export const MoreLikeThisAdGrid: React.FC<{ className?: string }> = memo(({ className = '' }) => (
  <NativeRectangleAd className={className} dualOnDesktop />
));
export const MobileBannerAd: React.FC<{ className?: string }> = BannerAd;
export const InFeedBannerAd: React.FC<{ className?: string }> = BannerAd;
export const NativeSquare1x1Ad: React.FC<{ className?: string }> = NativeRectangleAd;
export const NativeAdRow: React.FC<{ title?: string; className?: string }> = NativeBannerGridAd;
export const SkyscraperAd: React.FC<{ className?: string; side?: 'left' | 'right' }> = NativeRectangleAd;
export const CinemaHallAd: React.FC<{ lightMode?: 'strict' | 'normal' }> = BannerAd;
export const AdScriptLoader: React.FC<{
  keyId?: string;
  width?: number;
  height?: number;
  isNative?: boolean;
  autoRefreshSeconds?: number;
}> = memo(({ keyId = '', width = 300, height = 250, autoRefreshSeconds = 45 }) => {
  if (!keyId) return null;
  return <AdsterraFrameUnit zoneKey={keyId} width={width} height={height} autoRefreshSeconds={autoRefreshSeconds} />;
});

export default BannerAd;
