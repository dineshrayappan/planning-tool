import type { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  appId: 'com.esstee.smartplan',
  appName: 'ESSTEE Plan',
  webDir: 'dist',
  android: {
    allowMixedContent: true,
  },
  server: {
    url: 'https://planning-tool-plum.vercel.app',
    allowNavigation: ['planning-tool-plum.vercel.app', '*.vercel.app'],
    errorPath: 'offline.html',
    androidScheme: 'https',
    cleartext: true,
  },
};

export default config;
