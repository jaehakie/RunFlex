import { defineConfig } from 'vitest/config'
import { loadEnv } from 'vite'
import react from '@vitejs/plugin-react'
import { VitePWA } from 'vite-plugin-pwa'
import { createApi } from './server/api.mjs'

export default defineConfig(({ mode }) => {
  const api = createApi(loadEnv(mode, process.cwd(), ['RUNFLEX_', 'GOOGLE_', 'OPENAI_']))
  return {
    plugins: [
      {
        name: 'runflex-api',
        configureServer(server) { server.middlewares.use(api) },
        configurePreviewServer(server) { server.middlewares.use(api) },
      },
      react(),
      VitePWA({
        registerType: 'autoUpdate',
        includeAssets: ['favicon.svg', 'apple-touch-icon.png', 'runflex-runner.webp'],
        workbox: { navigateFallbackDenylist: [/^\/api\//] },
        manifest: {
          name: 'RunFlex',
          short_name: 'RunFlex',
          description: 'A running coach that adjusts your training when your calendar changes.',
          theme_color: '#e2f3e9',
          background_color: '#f6faf7',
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
