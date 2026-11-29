/// <reference types="vitest/config" />
import path from 'node:path'
import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

// https://vite.dev/config/
export default defineConfig({
  base: process.env.GITHUB_ACTIONS ? '/endfield-dashboard/' : '/',
  plugins: [react(), tailwindcss()],
  resolve: {
    alias: {
      '@': path.resolve(import.meta.dirname, './src'),
    },
  },
  test: {
    environment: 'jsdom',
    setupFiles: ['./src/test/setup.ts'],
    include: ['src/**/*.test.{ts,tsx}'],
    coverage: {
      provider: 'v8',
      include: [
        'src/domain/**',
        'src/charts/**',
        'src/theme/**',
        'src/i18n/index.ts',
        'src/app/**',
        'src/services/**',
        'src/store/**',
        'src/features/**/chart/**',
        'src/features/**/components/kpiMetrics.ts',
      ],
      reporter: ['text', 'lcov'],
    },
  },
})
