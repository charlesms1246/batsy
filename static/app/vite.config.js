import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { fileURLToPath } from 'node:url';

// The dev server swaps the Forge bridge for a fixture shim; the build never includes it.
export default defineConfig(({ command }) => ({
  base: './',
  plugins: [react()],
  resolve: command === 'serve'
    ? { alias: { '@forge/bridge': fileURLToPath(new URL('./dev/bridge.js', import.meta.url)) } }
    : {},
  build: { outDir: 'dist', chunkSizeWarningLimit: 400 },
}));
