import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { VitePWA } from 'vite-plugin-pwa';

export default defineConfig({
  base: './',
  build: { target: 'es2022', chunkSizeWarningLimit: 1200, rollupOptions: { output: { manualChunks: { map: ['maplibre-gl'], three: ['three'], react: ['react', 'react-dom', 'zustand'] } } } },
  plugins: [react(), VitePWA({
    registerType: 'autoUpdate', injectRegister: false,
    manifest: { name: 'Kshetra constituency manager', short_name: 'Kshetra', description: 'Constituency maps, campaign tracking and field work', theme_color: '#26345f', background_color: '#1b2033', display: 'standalone', start_url: './#map', icons: [{ src: 'icon.svg', sizes: 'any', type: 'image/svg+xml', purpose: 'any' }, { src: 'icon-192.png', sizes: '192x192', type: 'image/png' }, { src: 'icon-512.png', sizes: '512x512', type: 'image/png' }] },
    workbox: {
      // App shell and core geography are precached; imagery, terrain and buildings are kept as they are viewed.
      globPatterns: ['**/*.{js,css,html,svg,woff2}', 'data/*.json'], globIgnores: ['data/b/**'], maximumFileSizeToCacheInBytes: 4e6,
      runtimeCaching: [{ urlPattern: /\/data\/(b|sat|dem)\//, handler: 'CacheFirst', options: { cacheName: 'geo', expiration: { maxEntries: 900 } } }],
    },
  })],
});
