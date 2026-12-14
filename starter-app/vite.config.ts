import { localChecker } from './scripts/desk-server'
import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import { fileURLToPath } from 'node:url'
import { VitePWA } from 'vite-plugin-pwa'

export default defineConfig({
  build: {
    rolldownOptions: {
      output: {
        codeSplitting: {
          groups: [
            {
              name: 'firestore',
              test: /node_modules[\\/]@firebase[\\/]firestore/,
            },
            {
              name: 'firebase',
              test: /node_modules[\\/](@firebase|firebase)[\\/]/,
            },
            {
              name: 'react',
              test: /node_modules[\\/](react|react-dom|scheduler)[\\/]/,
            },
          ],
        },
      },
    },
  },
  resolve: { alias: { '@': fileURLToPath(new URL('./src', import.meta.url)) } },
  server: {
    host: '127.0.0.1',
    port: 5173,
    strictPort: true,
    fs: {
      strict: true,
      allow: ['.'],
      deny: [
        '.env',
        '.env.*',
        '**/*.{crt,pem,log,err}',
        '**/.git/**',
        '**/scripts/**',
        '**/tests/**',
        '**/e2e/**',
      ],
    },
    watch: {
      ignored: [
        '**/*.log',
        '**/*.err',
        '**/test-results/**',
        '**/playwright-report/**',
      ],
    },
  },
  plugins: [
    localChecker(),
    react(),
    tailwindcss(),
    VitePWA({
      registerType: 'prompt',
      manifest: {
        name: 'Crinkly Waterfall Pool Championship',
        short_name: 'Crinkly',
        background_color: '#121212',
        theme_color: '#121212',
        display: 'standalone',
        icons: [192, 512].map((size) => ({
          src: '/ball-' + size + '.png',
          sizes: size + 'x' + size,
          type: 'image/png',
        })),
      },
      workbox: {
        navigateFallback: 'index.html',
        globPatterns: ['**/*.{html,js,css,woff2,svg,png,webp}'],
      },
    }),
  ],
})
