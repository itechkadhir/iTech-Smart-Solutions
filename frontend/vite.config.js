import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import { apiProxy, apiTarget } from './apiTarget.mjs'

export default defineConfig(({ mode }) => {
  const proxy = apiProxy(apiTarget(mode))
  return {
    plugins: [react()],
    server: { proxy },
    preview: { proxy },
  }
})
