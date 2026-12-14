import { resolve } from 'node:path';
import { defineConfig } from 'electron-vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import type { Plugin } from 'vite';

/**
 * Dev server only: Vite's React refresh preamble is an inline script and its client starts a blob
 * worker, both refused by the strict policy in index.html (a white window). The built app keeps the
 * strict policy unchanged.
 */
function devCsp(): Plugin {
  const strict = "script-src 'self';";
  return {
    name: 'azizpos-dev-csp',
    apply: 'serve',
    transformIndexHtml(html) {
      if (!html.includes(strict)) throw new Error(`azizpos-dev-csp: "${strict}" not found in index.html`);
      return html.replace(strict, "script-src 'self' 'unsafe-inline'; worker-src 'self' blob:;");
    },
  };
}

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
    plugins: [react(), tailwindcss(), devCsp()],
    build: { rollupOptions: { input: { index: resolve(__dirname, 'src/renderer/index.html') } } },
  },
});
