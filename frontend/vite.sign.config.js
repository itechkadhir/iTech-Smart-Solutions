import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

export default defineConfig({
  plugins: [react()],
  publicDir: false,
  envDir: false,
  build: {
    outDir: 'tmp/signing',
    rolldownOptions: { input: 'sign.html' },
  },
})
