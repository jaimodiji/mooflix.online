import React, { useEffect, useState } from 'react';
import { ExternalLink, ShieldCheck, Sparkles, X } from 'lucide-react';
import {
  dismissAdFreePopup,
  getSafeSmartlinkUrl,
  grantFiveHourAdFreePass,
  markAdFreePopupShownInSession,
  shouldAutoShowAdFreePopup,
} from '../utils/smartlink';

interface AdFreeSmartlinkModalProps {
  isPlayerActive?: boolean;
}

export const AdFreeSmartlinkModal: React.FC<AdFreeSmartlinkModalProps> = ({
  isPlayerActive = false,
}) => {
  const [isOpen, setIsOpen] = useState(false);
  const smartlinkUrl = getSafeSmartlinkUrl();

  useEffect(() => {
    if (isPlayerActive) {
      setIsOpen(false);
      return;
    }

    if (!shouldAutoShowAdFreePopup()) return;

    const timer = window.setTimeout(() => {
      if (isPlayerActive || !shouldAutoShowAdFreePopup()) return;
      markAdFreePopupShownInSession();
      setIsOpen(true);
    }, 2200);

    return () => window.clearTimeout(timer);
  }, [isPlayerActive]);

  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        dismissAdFreePopup();
        setIsOpen(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isOpen]);

  const handleDismiss = () => {
    dismissAdFreePopup();
    setIsOpen(false);
  };

  const handleOpenSponsor = () => {
    grantFiveHourAdFreePass();
    setIsOpen(false);
  };

  if (!isOpen || isPlayerActive || !smartlinkUrl) return null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="mooflix-ad-popup-title"
      className="fixed inset-0 z-[190] flex items-center justify-center p-4 bg-black/70 backdrop-blur-md animate-in fade-in duration-200"
      onClick={handleDismiss}
    >
      <div
        className="relative w-full max-w-md rounded-2xl bg-[#0e0e16]/95 border border-white/15 p-5 sm:p-6 shadow-[0_24px_70px_rgba(0,0,0,0.9),0_0_30px_rgba(229,9,20,0.18)] text-white space-y-4 overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="absolute -top-12 -right-12 w-32 h-32 rounded-full bg-red-600/20 blur-3xl pointer-events-none" />

        <div className="relative flex items-start justify-between gap-3">
          <div className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-red-600/15 border border-red-500/30 text-red-400 text-[10px] font-bold uppercase tracking-wider">
            <Sparkles size={12} />
            <span>Sponsor Ad • 5h Pass</span>
          </div>

          <button
            type="button"
            onClick={handleDismiss}
            aria-label="Close ad popup"
            className="w-8 h-8 -mt-1 -mr-1 rounded-full bg-white/5 hover:bg-white/15 text-neutral-300 hover:text-white flex items-center justify-center transition-colors cursor-pointer shrink-0"
          >
            <X size={16} />
          </button>
        </div>

        <div className="relative space-y-1.5">
          <h2
            id="mooflix-ad-popup-title"
            className="text-lg sm:text-xl font-extrabold tracking-tight text-white"
          >
            Support MooFlix &amp; Stream Smoothly
          </h2>
          <p className="text-xs sm:text-sm text-neutral-300 leading-relaxed">
            Visit our sponsor ad once to support free HD streaming and activate an uninterrupted{' '}
            <strong className="text-white">5-Hour Ad-Free Pass</strong> across movies, series, and Live TV.
          </p>
        </div>

        <div className="relative flex items-center gap-2 rounded-xl bg-white/[0.04] border border-white/10 px-3 py-2 text-[11px] sm:text-xs text-neutral-300">
          <ShieldCheck size={15} className="text-emerald-400 shrink-0" />
          <span>Opens safely in a new tab · Works on mobile &amp; desktop</span>
        </div>

        <div className="relative flex flex-col gap-2 pt-1">
          <a
            href={smartlinkUrl}
            target="_blank"
            rel="noopener noreferrer"
            onClick={handleOpenSponsor}
            className="w-full min-h-[44px] px-4 py-2.5 rounded-xl bg-gradient-to-r from-[#e50914] to-[#c40710] hover:from-[#f40612] hover:to-[#d30812] active:scale-[0.98] text-white font-bold text-xs sm:text-sm shadow-lg shadow-red-600/30 flex items-center justify-center gap-2 transition-all cursor-pointer"
          >
            <span>Open Sponsor Ad (Unlock 5h Pass)</span>
            <ExternalLink size={14} className="shrink-0" />
          </a>

          <button
            type="button"
            onClick={handleDismiss}
            className="w-full min-h-[38px] px-4 py-2 rounded-xl bg-white/[0.06] hover:bg-white/[0.12] text-neutral-300 hover:text-white text-xs font-semibold transition-colors cursor-pointer"
          >
            Close &amp; Continue Browsing
          </button>
        </div>
      </div>
    </div>
  );
};

export default AdFreeSmartlinkModal;
