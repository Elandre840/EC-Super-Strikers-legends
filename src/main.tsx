import { createRoot } from 'react-dom/client';
import { registerSW } from 'virtual:pwa-register';
import App from './App.tsx';
import './index.css';

// Register service worker for offline play and automatic updates
registerSW({
  immediate: true,
  onOfflineReady() {
    console.info('EC Super Strikers is ready for offline play.');
  },
});

createRoot(document.getElementById('root')!).render(<App />);
