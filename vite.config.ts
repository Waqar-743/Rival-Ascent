import { defineConfig } from 'vite'
export default defineConfig({
  base: './',
  build: { target: 'es2022', assetsInlineLimit: 0, chunkSizeWarningLimit: 1200, modulePreload: false, rollupOptions: { output: { inlineDynamicImports: true } } },
})
