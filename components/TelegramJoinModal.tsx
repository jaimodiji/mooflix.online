import React, { useState, useEffect } from 'react';
import { Send, X } from 'lucide-react';

const STORAGE_KEY = 'mooflix_telegram_modal_dismissed_time';
const SESSION_KEY = 'mooflix_telegram_modal_session_shown';
const ONE_HOUR_MS = 60 * 60 * 1000;
const TELEGRAM_URL = 'https://t.me/+ziNHhQUYib5mNjk1';

const isDirectPlayerRoute = (): boolean => {
  if (typeof window === 'undefined') return false;
  const path = window.location.pathname.toLowerCase();
  return /^\/(watch|play|sport\/play|sports\/play|embed)(\/|$)/.test(path);
};

export const TelegramJoinModal: React.FC = () => {
  const [isVisible, setIsVisible] = useState(false);

  useEffect(() => {
    if (isDirectPlayerRoute()) return;

    try {
      const inSession = sessionStorage.getItem(SESSION_KEY);
      if (inSession) return;

      const lastDismissed = localStorage.getItem(STORAGE_KEY);
      if (lastDismissed) {
        const timeElapsed = Date.now() - parseInt(lastDismissed, 10);
        if (!Number.isNaN(timeElapsed) && timeElapsed < ONE_HOUR_MS) {
          return;
        }
      }

      const timer = window.setTimeout(() => {
        if (isDirectPlayerRoute()) return;
        setIsVisible(true);
        try {
          sessionStorage.setItem(SESSION_KEY, 'true');
        } catch {}
      }, 2500);

      return () => window.clearTimeout(timer);
    } catch {
      // Safe fallback
    }
  }, []);

  const handleDismiss = () => {
    try {
      localStorage.setItem(STORAGE_KEY, Date.now().toString());
      sessionStorage.setItem(SESSION_KEY, 'true');
    } catch {}
    setIsVisible(false);
  };

  const handleJoin = () => {
    try {
      localStorage.setItem(STORAGE_KEY, Date.now().toString());
      sessionStorage.setItem(SESSION_KEY, 'true');
    } catch {}
    setIsVisible(false);
  };

  if (!isVisible || isDirectPlayerRoute()) return null;

  return (
    <aside
      aria-label="Join MooFlix on Telegram"
      className="fixed bottom-20 sm:bottom-6 left-3 sm:left-6 z-40 max-w-[calc(100vw-88px)] sm:max-w-[310px] select-none animate-in fade-in slide-in-from-bottom-4 duration-300"
      style={{
        paddingBottom: 'env(safe-area-inset-bottom, 0px)',
        paddingLeft: 'env(safe-area-inset-left, 0px)',
      }}
    >
      <div className="relative rounded-2xl bg-[#11111a]/95 backdrop-blur-2xl border border-white/15 p-3.5 sm:p-4 shadow-[0_20px_50px_rgba(0,0,0,0.85),0_0_24px_rgba(0,136,204,0.18)] flex flex-col gap-2.5 overflow-hidden">
        <div className="absolute -top-10 -left-10 w-24 h-24 bg-[#0088cc]/20 rounded-full blur-2xl pointer-events-none" />

        <div className="relative flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <div className="w-7 h-7 rounded-lg bg-[#0088cc]/20 border border-[#0088cc]/40 flex items-center justify-center text-[#38bdf8] shrink-0">
              <Send size={14} className="-rotate-12" />
            </div>
            <span className="text-xs font-bold text-white tracking-wide truncate">
              Join MooFlix on Telegram
            </span>
          </div>

          <button
            type="button"
            onClick={handleDismiss}
            aria-label="Dismiss notice"
            className="w-8 h-8 -mr-1 -mt-1 rounded-full text-neutral-300 hover:text-white hover:bg-white/10 flex items-center justify-center transition-colors cursor-pointer shrink-0"
          >
            <X size={15} />
          </button>
        </div>

        <p className="relative text-[11px] sm:text-xs text-neutral-300 leading-relaxed">
          Get instant alerts for new 4K movies, OTT series, Hindi dubbed releases, and direct request support.
        </p>

        <a
          href={TELEGRAM_URL}
          target="_blank"
          rel="noopener noreferrer"
          onClick={handleJoin}
          className="relative w-full min-h-[40px] py-2 px-3 rounded-xl bg-gradient-to-r from-[#0088cc] to-[#00a8e8] hover:from-[#0077b5] hover:to-[#0096d1] active:scale-[0.98] text-white font-bold text-xs shadow-md shadow-[#0088cc]/30 flex items-center justify-center gap-1.5 transition-all cursor-pointer"
        >
          <Send size={13} className="-rotate-12 shrink-0" />
          <span>Join Telegram Channel</span>
        </a>
      </div>
    </aside>
  );
};

export default TelegramJoinModal;
