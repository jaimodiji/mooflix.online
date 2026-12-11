import React, { useEffect, useRef, useState } from 'react';
import { ExternalLink, Loader2, ShieldCheck, Sparkles } from 'lucide-react';
import {
  getSafeSmartlinkUrl,
  grantFiveHourAdFreePass,
  shouldAutoShowAdFreePopup,
} from '../utils/smartlink';

interface AdFreeSmartlinkModalProps {
  isPlayerActive?: boolean;
}

const UNLOCK_DELAY_MS = 20_000;

export const AdFreeSmartlinkModal: React.FC<AdFreeSmartlinkModalProps> = ({
  isPlayerActive = false,
}) => {
  const [isOpen, setIsOpen] = useState(false);
  const [isVerifying, setIsVerifying] = useState(false);
  const clickedAtRef = useRef<number | null>(null);
  const smartlinkUrl = getSafeSmartlinkUrl();

  useEffect(() => {
    if (isPlayerActive) {
      setIsOpen(false);
      return;
    }

    if (shouldAutoShowAdFreePopup()) {
      setIsOpen(true);
    }

    const handleAdFreeUpdate = () => {
      if (!shouldAutoShowAdFreePopup()) {
        setIsOpen(false);
        setIsVerifying(false);
        clickedAtRef.current = null;
      }
    };

    window.addEventListener('mooflix:adfree-updated', handleAdFreeUpdate);
    return () => window.removeEventListener('mooflix:adfree-updated', handleAdFreeUpdate);
  }, [isPlayerActive]);

  // Prevent background scrolling and Escape-key dismissal while gate is active
  useEffect(() => {
    if (!isOpen || isPlayerActive) return;

    const prevBodyOverflow = document.body.style.overflow;
    const prevHtmlOverflow = document.documentElement.style.overflow;
    document.body.style.overflow = 'hidden';
    document.documentElement.style.overflow = 'hidden';

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
      }
    };

    window.addEventListener('keydown', onKeyDown, true);
    return () => {
      document.body.style.overflow = prevBodyOverflow;
      document.documentElement.style.overflow = prevHtmlOverflow;
      window.removeEventListener('keydown', onKeyDown, true);
    };
  }, [isOpen, isPlayerActive]);

  // Unlock automatically 20 seconds after clicking the ad link (no visible countdown)
  useEffect(() => {
    if (!isVerifying) return;

    let timerId: number | null = null;
    const completeUnlock = () => {
      grantFiveHourAdFreePass();
      clickedAtRef.current = null;
      setIsVerifying(false);
      setIsOpen(false);
    };

    const scheduleRemaining = () => {
      if (timerId !== null) window.clearTimeout(timerId);
      const startedAt = clickedAtRef.current ?? Date.now();
      const elapsed = Date.now() - startedAt;
      const remaining = UNLOCK_DELAY_MS - elapsed;
      if (remaining <= 0) {
        completeUnlock();
        return;
      }
      timerId = window.setTimeout(completeUnlock, remaining);
    };

    scheduleRemaining();

    const onReturnFocus = () => {
      if (clickedAtRef.current !== null) {
        scheduleRemaining();
      }
    };

    window.addEventListener('focus', onReturnFocus);
    document.addEventListener('visibilitychange', onReturnFocus);

    return () => {
      if (timerId !== null) window.clearTimeout(timerId);
      window.removeEventListener('focus', onReturnFocus);
      document.removeEventListener('visibilitychange', onReturnFocus);
    };
  }, [isVerifying]);

  const handleOpenSponsor = (e: React.MouseEvent<HTMLAnchorElement>) => {
    if (isVerifying) {
      e.preventDefault();
      return;
    }
    clickedAtRef.current = Date.now();
    setIsVerifying(true);
  };

  if (!isOpen || isPlayerActive || !smartlinkUrl) return null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="mooflix-ad-popup-title"
      className="fixed inset-0 z-[250] flex items-center justify-center p-4 bg-black/80 backdrop-blur-md animate-in fade-in duration-200"
      onClick={(e) => e.stopPropagation()}
    >
      <div
        className="relative w-full max-w-md rounded-2xl bg-[#0e0e16]/95 border border-white/15 p-5 sm:p-6 shadow-[0_24px_70px_rgba(0,0,0,0.9),0_0_30px_rgba(229,9,20,0.18)] text-white space-y-4 overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="absolute -top-12 -right-12 w-32 h-32 rounded-full bg-red-600/20 blur-3xl pointer-events-none" />

        <div className="relative flex items-center justify-start">
          <div className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-red-600/15 border border-red-500/30 text-red-400 text-[10px] font-bold uppercase tracking-wider">
            <Sparkles size={12} />
            <span>Sponsor Ad • 5h Pass</span>
          </div>
        </div>

        <div className="relative space-y-1.5">
          <h2
            id="mooflix-ad-popup-title"
            className="text-lg sm:text-xl font-extrabold tracking-tight text-white"
          >
            Support MooFlix &amp; Stream Smoothly
          </h2>
          <p className="text-xs sm:text-sm text-neutral-300 leading-relaxed">
            Click our sponsor ad once to unlock full access across movies, series, and Live TV with an uninterrupted{' '}
            <strong className="text-white">5-Hour Ad-Free Pass</strong>.
          </p>
        </div>

        <div className="relative flex items-center gap-2 rounded-xl bg-white/[0.04] border border-white/10 px-3 py-2 text-[11px] sm:text-xs text-neutral-300">
          <ShieldCheck size={15} className="text-emerald-400 shrink-0" />
          <span>Opens safely in a new tab · Works on mobile &amp; desktop</span>
        </div>

        <div className="relative pt-1">
          {isVerifying ? (
            <div className="w-full min-h-[46px] px-4 py-3 rounded-xl bg-white/10 border border-white/15 text-white font-semibold text-xs sm:text-sm flex items-center justify-center gap-2.5">
              <Loader2 size={16} className="animate-spin text-red-400 shrink-0" />
              <span>Verifying visit &amp; unlocking access...</span>
            </div>
          ) : (
            <a
              href={smartlinkUrl}
              target="_blank"
              rel="noopener noreferrer"
              onClick={handleOpenSponsor}
              className="w-full min-h-[46px] px-4 py-2.5 rounded-xl bg-gradient-to-r from-[#e50914] to-[#c40710] hover:from-[#f40612] hover:to-[#d30812] active:scale-[0.98] text-white font-bold text-xs sm:text-sm shadow-lg shadow-red-600/30 flex items-center justify-center gap-2 transition-all cursor-pointer"
            >
              <span>Open Sponsor Ad (Unlock 5h Pass)</span>
              <ExternalLink size={14} className="shrink-0" />
            </a>
          )}
        </div>
      </div>
    </div>
  );
};

export default AdFreeSmartlinkModal;
