import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { defineConfig } from 'vite';

export default defineConfig({
  plugins: [react(), tailwindcss()],
  server: {
    // En desarrollo, /api se redirige a la API local
    proxy: { '/api': { target: process.env.API_DEV_URL || 'http://localhost:4000', changeOrigin: true } },
  },
  build: {
    target: 'es2020',
    rollupOptions: { output: { manualChunks: { react: ['react', 'react-dom'], qr: ['qrcode', 'jsqr'] } } },
  },
});
