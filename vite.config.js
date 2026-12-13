import { defineConfig } from 'vite';

export default defineConfig({ root: 'site', base: './', build: { target: 'esnext', outDir: '../dist', emptyOutDir: true } });
