import { defineConfig } from 'vitest/config'
import { loadEnv } from 'vite'
import react from '@vitejs/plugin-react'
import { VitePWA } from 'vite-plugin-pwa'
import { createApi } from './server/api.mjs'
import { createAccountApi } from './server/accounts.mjs'

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), ['RUNFLEX_', 'GOOGLE_', 'OPENAI_'])
  const api = createApi(env)
  function installApi(server: { middlewares: { use: (middleware: ReturnType<typeof createAccountApi> | ReturnType<typeof createApi>) => void }; httpServer?: { once: (name: 'close', cb: () => void) => unknown } | null }) {
    const accounts = createAccountApi(env, { purgeCalendar: api.purgeAccount })
    server.middlewares.use(accounts)
    server.middlewares.use(api)
    server.httpServer?.once('close', accounts.close)
  }
  return {
    plugins: [
      {
        name: 'runflex-api',
        configureServer: installApi,
        configurePreviewServer: installApi,
      },
      react(),
      VitePWA({
        registerType: 'autoUpdate',
        includeAssets: ['favicon.svg', 'apple-touch-icon.png', 'runflex-runner.webp'],
        workbox: { navigateFallbackDenylist: [/^\/api\//, /^\/privacy\.html$/], importScripts: ['runflex-push.js'] },
        manifest: {
          name: 'RunFlex',
          short_name: 'RunFlex',
          description: 'A running coach that adjusts your training when your calendar changes.',
          theme_color: '#ffffff',
          background_color: '#fafbf8',
          display: 'standalone',
          icons: [
            { src: 'pwa-192x192.png', sizes: '192x192', type: 'image/png' },
            { src: 'pwa-512x512.png', sizes: '512x512', type: 'image/png' },
            { src: 'pwa-maskable-512x512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
          ],
        },
      }),
    ],
    test: {
      environment: 'node',
      include: ['src/**/*.test.{ts,tsx}', 'server/**/*.test.mjs'],
    },
  }
})
