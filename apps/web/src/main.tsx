import { createRoot } from 'react-dom/client';
import '@fontsource-variable/inter/wght.css';
import '@fontsource-variable/anek-telugu/wdth.css';
import './styles.css';
import { App } from './App.tsx';
import { boot } from './store.ts';
createRoot(document.getElementById('root')!).render(<App />); boot();
// Service workers are unavailable in some embedded previews; the app still works without one.
if ('serviceWorker' in navigator && import.meta.env.PROD && window.top === window) import('virtual:pwa-register').then(m => m.registerSW({ immediate: true })).catch(() => {});
