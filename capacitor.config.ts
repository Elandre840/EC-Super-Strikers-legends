import type { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  appId: 'za.co.ecsuperstrikers.test',
  appName: 'EC Super Strikers',
  webDir: 'dist',
  server: {
    androidScheme: 'https',
  },
  android: {
    backgroundColor: '#090b0f',
    allowMixedContent: false,
    webContentsDebuggingEnabled: false,
  },
};

export default config;
