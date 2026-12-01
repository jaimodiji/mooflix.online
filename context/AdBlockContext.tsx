import React, { createContext, useContext, useState, useEffect } from 'react';

interface AdBlockContextType {
  isAdBlockDetected: boolean;
  isAdBlockOn: boolean;
  isAdsFreeMode: boolean;
  isAdSenseSafeMode: boolean;
  toggleAdsFreeMode: () => void;
  toggleAdSenseSafeMode: () => void;
  recheckAdBlock: () => Promise<boolean>;
  toggleAdBlock: () => void;
  setAdBlock: (val: boolean) => void;
}

const AdBlockContext = createContext<AdBlockContextType>({
  isAdBlockDetected: false,
  isAdBlockOn: false,
  isAdsFreeMode: false,
  isAdSenseSafeMode: false,
  toggleAdsFreeMode: () => {},
  toggleAdSenseSafeMode: () => {},
  recheckAdBlock: async () => false,
  toggleAdBlock: () => {},
  setAdBlock: () => {},
});

export const runAdBlockDetection = async (): Promise<boolean> => false;

export const AdBlockProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [isAdsFreeMode] = useState<boolean>(false);

  useEffect(() => {
    try {
      document.body.classList.remove('ads-free-mode');
      document.body.style.overflow = '';
    } catch {}
  }, []);

  return (
    <AdBlockContext.Provider
      value={{
        isAdBlockDetected: false,
        isAdBlockOn: false,
        isAdsFreeMode,
        isAdSenseSafeMode: false,
        toggleAdsFreeMode: () => {},
        toggleAdSenseSafeMode: () => {},
        recheckAdBlock: async () => false,
        toggleAdBlock: () => {},
        setAdBlock: () => {},
      }}
    >
      {children}
    </AdBlockContext.Provider>
  );
};

export const useAdBlock = () => useContext(AdBlockContext);
export default AdBlockContext;
