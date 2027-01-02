import React from 'react';
import { createRoot } from 'react-dom/client';
import { AdminPortal } from './components/AdminPortal';
import './index.css';

const App = () => (
  <div className="min-h-screen bg-zinc-950 text-white">
    <React.Suspense fallback={<div className="mx-auto flex min-h-screen max-w-7xl items-center justify-center px-6 text-sm text-zinc-400">Loading admin view…</div>}>
      <AdminPortal />
    </React.Suspense>
  </div>
);

createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>
);

// PWA: register the service worker (needed for install + push notifications)
if (typeof window !== 'undefined' && 'serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/sw.js', { scope: '/' }).catch((err) => {
      console.warn('Service worker registration failed:', err);
    });
  });
}
