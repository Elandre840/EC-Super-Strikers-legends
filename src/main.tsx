import { createRoot } from 'react-dom/client';
import { registerSW } from 'virtual:pwa-register';
import App from './App.tsx';
import { isNativeApp } from './utils/platform';
import './index.css';

// Register service worker for browser PWA offline play.
// Inside the Capacitor APK, assets are already bundled locally in the app package.
if (!isNativeApp()) {
  registerSW({
    immediate: true,
    onOfflineReady() {
      console.info('EC Super Strikers is ready for offline play.');
    },
  });
}

createRoot(document.getElementById('root')!).render(<App />);
