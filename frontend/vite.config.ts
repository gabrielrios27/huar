import { existsSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

import react from '@vitejs/plugin-react'
import { defineConfig, type Plugin } from 'vite'
import { nodePolyfills } from 'vite-plugin-node-polyfills'

const koios = {
  target: 'https://preprod.koios.rest',
  changeOrigin: true,
  rewrite: (p: string) => p.replace(/^\/koios/, ''),
}

// Our Huar validators come from the project's CIP-57 blueprint, written by the
// on-chain build. When it is missing the app still runs, without those rules.
const blueprintPath = fileURLToPath(new URL('../blueprint/plutus.json', import.meta.url))
const blueprint = existsSync(blueprintPath) ? JSON.parse(readFileSync(blueprintPath, 'utf8')) : null

// The blueprint is read once, when the server starts. A later on-chain build
// (`just build`) rewrites it: restart, or the app keeps issuing accounts with
// the validators of the day the server started.
const blueprintWatch: Plugin = {
  name: 'huar-blueprint-watch',
  configureServer(server) {
    server.watcher.add(blueprintPath)
    server.watcher.on('change', (file) => {
      if (resolve(file) !== resolve(blueprintPath)) return
      server.config.logger.info('blueprint/plutus.json changed: restarting with the new validators')
      void server.restart()
    })
  },
}

export default defineConfig({
  define: { __HUAR_BLUEPRINT__: JSON.stringify(blueprint) },
  plugins: [blueprintWatch, react(), nodePolyfills({ include: ['buffer', 'crypto', 'stream', 'util', 'process'], globals: { Buffer: true, global: true, process: true } })],
  build: { target: 'es2022', chunkSizeWarningLimit: 8000 },
  // Koios' public API answers browsers without CORS headers, so the app reaches
  // it through this same-origin proxy (dev server and `vite preview`).
  server: { port: 5173, proxy: { '/koios': koios } },
  preview: { port: 5173, proxy: { '/koios': koios } },
})
