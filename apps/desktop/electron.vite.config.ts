import { resolve } from 'node:path';
import { defineConfig } from 'electron-vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

const WORKSPACE = ['@azizpos/core', '@azizpos/db', '@azizpos/schema', '@azizpos/sync'];

export default defineConfig({
  main: {
    build: {
      externalizeDeps: { exclude: WORKSPACE },
      rollupOptions: { input: { index: resolve(__dirname, 'src/main/index.ts') }, external: ['pg'] },
    },
  },
  preload: {
    build: {
      externalizeDeps: { exclude: WORKSPACE },
      rollupOptions: { input: { index: resolve(__dirname, 'src/preload/index.ts') }, output: { format: 'cjs', entryFileNames: '[name].cjs' } },
    },
  },
  renderer: {
    root: resolve(__dirname, 'src/renderer'),
    plugins: [react(), tailwindcss()],
    build: { rollupOptions: { input: { index: resolve(__dirname, 'src/renderer/index.html') } } },
  },
});
