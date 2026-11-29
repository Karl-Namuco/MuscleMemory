import { Agent } from 'node:http'
import { defineConfig, type ProxyOptions } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import { VitePWA } from 'vite-plugin-pwa'

const firestoreEmulatorProxy: ProxyOptions = {
  target: 'http://127.0.0.1:8080',
  changeOrigin: true,
  agent: new Agent({ keepAlive: false }),
  configure(proxy) {
    proxy.on('proxyRes', (upstream, _request, response) => {
      // Keep emulator streams intact while avoiding reused browser sockets.
      upstream.headers.connection = 'close'
      delete upstream.headers['keep-alive']
      response.shouldKeepAlive = false
    })
  },
}

export default defineConfig({
  server: {
    watch: { ignored: ['**/playwright-report/**', '**/test-results/**', '**/.firebase/**'] },
    proxy:
      process.env.VITE_FIREBASE_EMULATOR_PROXY === 'true'
        ? {
            '/google.firestore.v1.Firestore': firestoreEmulatorProxy,
            '/v1/projects': firestoreEmulatorProxy,
          }
        : undefined,
  },
  plugins: [
    react(),
    tailwindcss(),
    VitePWA({
      registerType: 'prompt',
      includeAssets: ['icons/*.png', 'icons/icon.svg'],
      manifest: {
        name: 'Muscle Memory',
        short_name: 'Muscle Memory',
        description: 'Training that adapts to your life.',
        theme_color: '#0d0d0d',
        background_color: '#0d0d0d',
        display: 'standalone',
        start_url: '/today',
        scope: '/',
        icons: [
          { src: '/icons/icon-192.png', sizes: '192x192', type: 'image/png' },
          { src: '/icons/icon-512.png', sizes: '512x512', type: 'image/png' },
          {
            src: '/icons/icon-maskable.png',
            sizes: '512x512',
            type: 'image/png',
            purpose: 'maskable',
          },
        ],
      },
      workbox: {
        globPatterns: ['**/*.{js,css,html,woff2,png,svg}'],
        navigateFallback: '/index.html',
        navigateFallbackDenylist: [/^\/__/],
        cleanupOutdatedCaches: true,
      },
      devOptions: { enabled: false },
    }),
  ],
  build: {
    target: 'safari16.4',
    rolldownOptions: {
      output: {
        codeSplitting: {
          groups: [
            {
              name: 'firebase-firestore',
              test: /node_modules[\\/]@firebase[\\/]firestore[\\/]/,
              priority: 40,
            },
            {
              name: 'firebase-auth',
              test: /node_modules[\\/]@firebase[\\/]auth[\\/]/,
              priority: 30,
            },
            {
              name: 'firebase-core',
              test: /node_modules[\\/](@firebase|firebase)[\\/]/,
              priority: 20,
            },
            {
              name: 'react',
              test: /node_modules[\\/](react|react-dom|scheduler)[\\/]/,
              priority: 10,
            },
          ],
        },
      },
    },
  },
})
