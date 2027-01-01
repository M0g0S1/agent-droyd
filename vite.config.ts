// language: TypeScript, file: vite.config.ts
import { defineConfig } from 'vite';

// Relative base so the built site works at a domain root and under a GitHub Pages project path.
export default defineConfig({
  base: './',
});
