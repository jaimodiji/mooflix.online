import React, { memo, useEffect, useRef, useState } from 'react';
import { ADSTERRA_CONFIG } from '../config/adsterraConfig';

export const AD_KEYS = {
  DESKTOP_LEADERBOARD_728x90: '',
  MOBILE_BANNER_320x50: '',
  NATIVE_RECTANGLE_300x250: '',
  BANNER_468x60: '',
  SMARTLINK_DIRECT: '',
};

// Adsterra Native Banner uses a single fixed DOM id (#container-5447c81c3724d5063cece1b0ce181113).
// Ensure only one mounted ad slot claims that id at a time so Adsterra renders cleanly without duplicate IDs.
let activeNativeOwner: symbol | null = null;
const nativeListeners = new Set<() => void>();

const notifyNativeListeners = () => {
  nativeListeners.forEach((cb) => cb());
};

const AdsterraNativeSlot: React.FC<{ className?: string }> = memo(({ className = '' }) => {
  const instanceIdRef = useRef<symbol>(Symbol('adsterra-native-slot'));
  const wrapperRef = useRef<HTMLDivElement>(null);
  const [isOwner, setIsOwner] = useState<boolean>(false);

  const scriptUrl = ADSTERRA_CONFIG.nativeScriptUrl;
  const containerId = ADSTERRA_CONFIG.nativeContainerId;

  useEffect(() => {
    if (!scriptUrl || !containerId) return;
    const myId = instanceIdRef.current;

    const tryClaim = () => {
      if (activeNativeOwner === null) {
        activeNativeOwner = myId;
      }
      setIsOwner(activeNativeOwner === myId);
    };

    tryClaim();
    nativeListeners.add(tryClaim);

    return () => {
      nativeListeners.delete(tryClaim);
      if (activeNativeOwner === myId) {
        activeNativeOwner = null;
        notifyNativeListeners();
      }
    };
  }, [scriptUrl, containerId]);

  useEffect(() => {
    if (!isOwner || !scriptUrl || !containerId || typeof document === 'undefined') return;
    const existingScript = document.getElementById('mooflix-adsterra-native-script');
    if (existingScript) {
      existingScript.remove();
    }

    const script = document.createElement('script');
    script.id = 'mooflix-adsterra-native-script';
    script.async = true;
    script.setAttribute('fetchpriority', 'high');
    script.setAttribute('data-cfasync', 'false');
    script.src = scriptUrl;

    const parent = wrapperRef.current || document.body;
    parent.appendChild(script);

    return () => {
      const s = document.getElementById('mooflix-adsterra-native-script');
      if (s && s.parentNode === parent) {
        s.remove();
      }
    };
  }, [isOwner, scriptUrl, containerId]);

  if (!scriptUrl || !containerId || !isOwner) return null;

  return (
    <div ref={wrapperRef} className={`w-full max-w-6xl mx-auto px-3 sm:px-6 my-4 ${className}`}>
      <div id={containerId} className="w-full min-h-[1px]" />
    </div>
  );
});

interface AdsterraFrameUnitProps {
  zoneKey: string;
  scriptUrl?: string;
  width: number;
  height: number;
  autoRefreshSeconds?: number;
  className?: string;
}

export const AdsterraFrameUnit: React.FC<AdsterraFrameUnitProps> = memo(() => null);

interface BannerAdProps {
  className?: string;
  isLightMode?: boolean;
}

export const BannerAd: React.FC<BannerAdProps> = memo(() => null);

export const NativeRectangleAd: React.FC<{ className?: string; dualOnDesktop?: boolean }> = memo(({ className = '' }) => (
  <AdsterraNativeSlot className={className} />
));

export const NativeBannerGridAd: React.FC<{ className?: string }> = memo(({ className = '' }) => (
  <AdsterraNativeSlot className={className} />
));

export const StickyBottomAd: React.FC = memo(() => null);

export const MovieCardAd: React.FC<{ className?: string }> = NativeRectangleAd;
export const NativeAdCard: React.FC<{ className?: string; isLightMode?: boolean }> = NativeRectangleAd;
export const Square1x1Ad: React.FC<{ className?: string }> = NativeRectangleAd;
export const MoreLikeThisAdGrid: React.FC<{ className?: string }> = NativeRectangleAd;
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
}> = memo(() => null);

export default BannerAd;
