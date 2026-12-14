import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

// Backend dev server, overridable when port 3000 is taken (BACKEND_URL=http://127.0.0.1:3010 npm run dev)
const backendUrl = process.env.BACKEND_URL || 'http://127.0.0.1:3000'

// https://vitejs.dev/config/
export default defineConfig({
  plugins: [react()],
  build: {
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (id.includes('commonjsHelpers')) {
            return 'vendor-react';
          }
          if (!id.includes('node_modules')) return;
          if (id.includes('/react-dom/') || id.includes('/react/') || id.includes('/scheduler/')) {
            return 'vendor-react';
          }
          if (
            id.includes('/recharts/') ||
            id.includes('/d3-') ||
            id.includes('/victory-vendor/') ||
            id.includes('/@reduxjs/toolkit/') ||
            id.includes('/react-redux/') ||
            id.includes('/redux/') ||
            id.includes('/immer/') ||
            id.includes('/es-toolkit/') ||
            id.includes('/decimal.js-light/') ||
            id.includes('/reselect/')
          ) {
            return 'vendor-charts';
          }
          if (id.includes('/date-fns') || id.includes('/@date-fns/')) {
            return 'vendor-dates';
          }
          if (id.includes('/axios/')) {
            return 'vendor-http';
          }
          if (
            id.includes('/zod/') ||
            id.includes('/react-hook-form/') ||
            id.includes('/@hookform/')
          ) {
            return 'vendor-forms';
          }
        },
      },
    },
  },
  server: {
    proxy: {
      '/api': {
        target: backendUrl, // Leitet an Backend weiter
        changeOrigin: true,
        secure: false,
      },
      '/uploads': {
        target: backendUrl,
        changeOrigin: true,
        secure: false,
      }
    }
  }
})
