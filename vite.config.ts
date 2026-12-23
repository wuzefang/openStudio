import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  clearScreen: false,
  server: {
    port: 1420,
    strictPort: true,
    proxy: {
      '/api': {
        target: 'http://127.0.0.1:4789',
        changeOrigin: true,
      },
      '/media': {
        target: 'http://127.0.0.1:4789',
        changeOrigin: true,
      },
      '/project-media': {
        target: 'http://127.0.0.1:4789',
        changeOrigin: true,
      },
      '/exports': {
        target: 'http://127.0.0.1:4789',
        changeOrigin: true,
      },
    },
  },
  envPrefix: ['VITE_', 'TAURI_ENV_*'],
  build: {
    target: 'es2022',
    minify: 'esbuild',
    sourcemap: false,
  },
});
