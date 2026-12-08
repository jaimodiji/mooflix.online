import React, { useEffect, useRef, useState } from 'react';
import { Clock, ExternalLink, ShieldCheck, X } from 'lucide-react';
import {
  dismissAdFreePopup,
  getRemainingAdFreeMs,
  getSafeSmartlinkUrl,
  grantFiveHourAdFreePass,
  markAdFreePopupShownInSession,
  shouldAutoShowAdFreePopup,
} from '../utils/smartlink';

const POST_CLICK_WAIT_MS = 20 * 1000;

const isDirectPlayerRoute = (): boolean => {
  if (typeof window === 'undefined') return false;
  const path = window.location.pathname.toLowerCase();
  return /^\/(watch|play|sport\/play|sports\/play|embed)(\/|$)/.test(path);
};

export const AdFreeSmartlinkModal: React.FC = () => {
  const [isVisible, setIsVisible] = useState(false);
  const [unlockDeadline, setUnlockDeadline] = useState<number | null>(null);
  const completedRef = useRef(false);

  const smartlinkUrl = getSafeSmartlinkUrl();

  useEffect(() => {
    if (isDirectPlayerRoute()) return;

    let timer: number | undefined;
    if (shouldAutoShowAdFreePopup()) {
      timer = window.setTimeout(() => {
        if (isDirectPlayerRoute() || !shouldAutoShowAdFreePopup()) return;
        markAdFreePopupShownInSession();
        completedRef.current = false;
        setUnlockDeadline(null);
        setIsVisible(true);
      }, 3200);
    }

    const handleManualOpen = () => {
      if (isDirectPlayerRoute()) return;
      if (getRemainingAdFreeMs() > 0) return;
      completedRef.current = false;
      setUnlockDeadline(null);
      setIsVisible(true);
    };

    window.addEventListener('mooflix:open-adfree-popup', handleManualOpen);
    return () => {
      if (timer) window.clearTimeout(timer);
      window.removeEventListener('mooflix:open-adfree-popup', handleManualOpen);
    };
  }, []);

  useEffect(() => {
    if (!isVisible || unlockDeadline === null) return;

    const tick = () => {
      if (unlockDeadline - Date.now() <= 0) {
        if (!completedRef.current) {
          completedRef.current = true;
          grantFiveHourAdFreePass();
          setIsVisible(false);
          setUnlockDeadline(null);
        }
      }
    };

    tick();
    const interval = window.setInterval(tick, 250);
    document.addEventListener('visibilitychange', tick);

    return () => {
      window.clearInterval(interval);
      document.removeEventListener('visibilitychange', tick);
    };
  }, [isVisible, unlockDeadline]);

  const handleAdClick = () => {
    if (unlockDeadline !== null) return;
    completedRef.current = false;
    setUnlockDeadline(Date.now() + POST_CLICK_WAIT_MS);
  };

  const handleDismiss = () => {
    dismissAdFreePopup();
    setIsVisible(false);
    setUnlockDeadline(null);
  };

  if (!isVisible || isDirectPlayerRoute()) return null;

  const isWaitingUnlock = unlockDeadline !== null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="ad-free-popup-title"
      onClick={handleDismiss}
      className="fixed inset-0 z-[135] flex items-center justify-center p-4 bg-black/80 backdrop-blur-md animate-in fade-in duration-200"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="relative w-full max-w-[390px] rounded-2xl bg-[#0e0e14] border border-white/15 p-5 sm:p-6 shadow-[0_24px_64px_rgba(0,0,0,0.9),0_0_32px_rgba(229,9,20,0.16)] overflow-hidden"
      >
        <div className="absolute -top-16 -right-16 w-40 h-40 bg-[#e50914]/15 rounded-full blur-3xl pointer-events-none" />
        <button
          type="button"
          onClick={handleDismiss}
          aria-label="Close popup"
          className="absolute top-3.5 right-3.5 z-10 w-8 h-8 rounded-full bg-white/10 hover:bg-white/20 text-neutral-300 hover:text-white flex items-center justify-center transition cursor-pointer"
        >
          <X size={16} />
        </button>

        <div className="relative flex items-center gap-3 mb-4">
          <div
            className={`w-11 h-11 rounded-xl flex items-center justify-center shrink-0 border ${
              isWaitingUnlock
                ? 'bg-emerald-500/15 border-emerald-500/40 text-emerald-400'
                : 'bg-[#e50914]/15 border-[#e50914]/40 text-[#ff4d57]'
            }`}
          >
            {isWaitingUnlock ? <Clock size={22} /> : <ShieldCheck size={22} />}
          </div>
          <div className="min-w-0 pr-8">
            <p className="text-[11px] font-bold uppercase tracking-wider text-neutral-400">
              MooFlix Pass
            </p>
            <h2
              id="ad-free-popup-title"
              className="text-base sm:text-lg font-bold text-white leading-snug tracking-tight"
            >
              {isWaitingUnlock
                ? 'Please complete the task'
                : 'Complete the task to unlock unlimited free content'}
            </h2>
          </div>
        </div>

        {isWaitingUnlock ? (
          <div className="relative space-y-4">
            <p className="text-sm text-neutral-300 leading-relaxed">
              Please complete the task in the opened page to unlock{' '}
              <span className="text-white font-semibold tabular-nums">5 hours</span> of unlimited free ad-free content.
            </p>

            {smartlinkUrl ? (
              <a
                href={smartlinkUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="w-full min-h-[48px] px-4 py-3 rounded-xl bg-gradient-to-r from-[#e50914] to-[#b90710] hover:from-[#f40612] hover:to-[#d10813] active:scale-[0.98] text-white font-bold text-sm shadow-lg shadow-[#e50914]/30 flex items-center justify-center gap-2 transition-all cursor-pointer text-center"
              >
                <span>Click Here</span>
                <ExternalLink size={16} className="shrink-0" />
              </a>
            ) : (
              <button
                type="button"
                className="w-full min-h-[48px] px-4 py-3 rounded-xl bg-gradient-to-r from-[#e50914] to-[#b90710] hover:from-[#f40612] hover:to-[#d10813] active:scale-[0.98] text-white font-bold text-sm shadow-lg shadow-[#e50914]/30 flex items-center justify-center gap-2 transition-all cursor-pointer text-center"
              >
                <span>Click Here</span>
                <ExternalLink size={16} className="shrink-0" />
              </button>
            )}
          </div>
        ) : (
          <div className="relative space-y-4">
            <p className="text-sm text-neutral-300 leading-relaxed">
              Complete one quick task to unlock{' '}
              <span className="text-white font-semibold tabular-nums">5 hours</span> of unlimited free, ad-free content.
            </p>

            <div className="rounded-xl bg-white/[0.04] border border-white/10 px-4 py-3 flex items-center justify-between">
              <span className="text-xs font-medium text-neutral-400 flex items-center gap-2">
                <Clock size={15} className="text-[#ff4d57]" />
                Unlimited Free Access
              </span>
              <span className="text-sm font-bold text-white tabular-nums">
                5 Hours (05:00:00)
              </span>
            </div>

            {smartlinkUrl ? (
              <a
                href={smartlinkUrl}
                target="_blank"
                rel="noopener noreferrer"
                onClick={handleAdClick}
                className="w-full min-h-[48px] px-4 py-3 rounded-xl bg-gradient-to-r from-[#e50914] to-[#b90710] hover:from-[#f40612] hover:to-[#d10813] active:scale-[0.98] text-white font-bold text-sm shadow-lg shadow-[#e50914]/30 flex items-center justify-center gap-2 transition-all cursor-pointer"
              >
                <span>Click Here</span>
                <ExternalLink size={16} className="shrink-0" />
              </a>
            ) : (
              <button
                type="button"
                onClick={handleAdClick}
                className="w-full min-h-[48px] px-4 py-3 rounded-xl bg-gradient-to-r from-[#e50914] to-[#b90710] hover:from-[#f40612] hover:to-[#d10813] active:scale-[0.98] text-white font-bold text-sm shadow-lg shadow-[#e50914]/30 flex items-center justify-center gap-2 transition-all cursor-pointer"
              >
                <span>Click Here</span>
                <ExternalLink size={16} className="shrink-0" />
              </button>
            )}
          </div>
        )}
      </div>
    </div>
  );
};

export default AdFreeSmartlinkModal;
