const config = {
  appId: 'com.bandpulse.app',
  appName: 'BandPulse',
  webDir: 'dist',
  server: {
    // The LAN relay speaks ws:// (not wss://) on a private hotspot.
    androidScheme: 'http',
    cleartext: true,
  },
  android: {
    allowMixedContent: true,
  },
};

export default config;
