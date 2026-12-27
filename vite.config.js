import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

const rawBase = (process.env.VITE_BASE_PATH || '').trim();
const basePath = !rawBase
  ? '/courier-app/'
  : rawBase === './' || rawBase === '.'
    ? './'
    : `/${rawBase.replace(/^\/+|\/+$/g, '')}/`;

export default defineConfig({
  base: basePath,
  plugins: [react(), tailwindcss()],
  server: {
    port: 3000,
    host: '0.0.0.0',
    allowedHosts: true,
    headers: {
      'Cache-Control': 'no-cache, no-store, must-revalidate',
    },
  },
  preview: {
    port: 3000,
    host: '0.0.0.0',
    allowedHosts: true,
    headers: {
      'Cache-Control': 'no-cache, no-store, must-revalidate',
    },
  },
  build: {
    outDir: 'dist',
    assetsDir: 'assets',
    sourcemap: false,
    rollupOptions: {
      output: {
        manualChunks: {
          'vendor-react': ['react', 'react-dom'],
          'vendor-leaflet': ['leaflet'],
          'vendor-maplibre': ['maplibre-gl'],
          'vendor-icons': ['lucide-react'],
          'vendor-barcode': ['jsbarcode', 'qrcode.react'],
          'vendor-scanner': ['html5-qrcode'],
        },
      },
    },
  },
});
