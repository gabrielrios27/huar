import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'
import { nodePolyfills } from 'vite-plugin-node-polyfills'

const koios = {
  target: 'https://preprod.koios.rest',
  changeOrigin: true,
  rewrite: (p: string) => p.replace(/^\/koios/, ''),
}

export default defineConfig({
  plugins: [react(), nodePolyfills({ include: ['buffer', 'crypto', 'stream', 'util', 'process'], globals: { Buffer: true, process: true } })],
  build: { target: 'es2022', chunkSizeWarningLimit: 8000 },
  // Koios' public API answers browsers without CORS headers, so the app reaches
  // it through this same-origin proxy (dev server and `vite preview`).
  server: { port: 5173, proxy: { '/koios': koios } },
  preview: { port: 5173, proxy: { '/koios': koios } },
})
