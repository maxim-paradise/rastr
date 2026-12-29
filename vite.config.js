import { defineConfig } from 'vite';

// Relative paths, so the build can live in any folder of a site.
export default defineConfig({
  base: './',
  worker: { format: 'es' },
  build: { target: 'es2022' },
});
