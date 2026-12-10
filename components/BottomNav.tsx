import React from 'react';
import { Home, Tv, Film, Flame, Trophy } from 'lucide-react';

interface BottomNavProps {
  activeTab: string;
  isSearchOpen?: boolean;
  searchQuery?: string;
  onNavigate: (tab: string) => void;
  onSearchClick?: () => void;
}

export const BottomNav: React.FC<BottomNavProps> = ({ 
  activeTab, 
  isSearchOpen,
  onNavigate, 
  onSearchClick,
}) => {
  // Mobile & Tablet navigation items
  const navItems = [
    { id: 'home', label: 'Home', icon: Home },
    { id: 'movies', label: 'Movies', icon: Film },
    { id: 'series', label: 'Shows', icon: Tv },
    { id: 'anime', label: 'Anime', icon: Flame },
    { id: 'sports', label: 'Sports & Live TV', icon: Trophy },
  ];

  return (
    <nav className="lg:hidden fixed bottom-3 left-4 right-4 sm:left-1/2 sm:-translate-x-1/2 sm:w-[400px] sm:max-w-[92vw] z-[100] h-14 bg-[#0b0b12]/92 backdrop-blur-xl rounded-full px-3 select-none shadow-[0_12px_32px_rgba(0,0,0,0.8)] flex items-center">
      <div className="flex items-center justify-around w-full">
        {navItems.map((item) => {
          const Icon = item.icon;
          const isActive = activeTab === item.id;

          return (
            <button
              key={item.id}
              type="button"
              onClick={() => onNavigate(item.id)}
              aria-label={item.label}
              title={item.label}
              className={`relative flex items-center justify-center w-11 h-11 rounded-full transition-all duration-200 cursor-pointer select-none active:scale-90 touch-manipulation ${
                isActive
                  ? 'bg-gradient-to-tr from-[#e50914] via-[#f42b38] to-[#ff6b4a] text-white shadow-[0_6px_18px_rgba(229,9,20,0.45)] scale-105'
                  : 'text-neutral-400 hover:text-white hover:bg-white/10'
              }`}
            >
              <Icon
                size={20}
                strokeWidth={isActive ? 2.4 : 1.9}
                className="transition-transform duration-200"
              />
            </button>
          );
        })}
      </div>
    </nav>
  );
};

export default BottomNav;
