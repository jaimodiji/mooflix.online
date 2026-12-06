
import React from 'react';
import ReactDOM from 'react-dom/client';
import { BrowserRouter } from 'react-router-dom';
import App from './App';
import ErrorBoundary from './components/ErrorBoundary';
import { AdBlockProvider } from './context/AdBlockContext';
import './src/index.css';

const rootElement = document.getElementById('root');
if (!rootElement) {
  throw new Error("Could not find root element to mount to");
}

// Recover gracefully if a new deployment invalidated an old hashed lazy JS chunk
window.addEventListener('vite:preloadError', (event) => {
  event.preventDefault?.();
  try {
    const lastReload = Number(sessionStorage.getItem('mooflix_preload_reload_ts') || '0');
    if (Date.now() - lastReload > 20000) {
      sessionStorage.setItem('mooflix_preload_reload_ts', String(Date.now()));
      window.location.reload();
    }
  } catch {
    window.location.reload();
  }
});

// Global error handler for uncaught module/promise errors (prevents third-party embed script rejections from crashing the app)
window.addEventListener('unhandledrejection', (event) => {
  console.warn('Handled Promise Rejection:', event.reason);
  event.preventDefault?.();
});

window.onerror = (message, source, lineno, colno, error) => {
  console.warn('Global Error caught:', message, 'at', source, lineno, ':', colno, error);
  return true;
};

const root = ReactDOM.createRoot(rootElement);
root.render(
  <React.StrictMode>
    <ErrorBoundary fallbackTitle="MooFlix ran into a display error">
      <BrowserRouter>
        <AdBlockProvider>
          <App />
        </AdBlockProvider>
      </BrowserRouter>
    </ErrorBoundary>
  </React.StrictMode>
);
