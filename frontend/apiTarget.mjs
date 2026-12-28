import { fileURLToPath } from 'node:url'
import { loadEnv } from 'vite'

const frontend = fileURLToPath(new URL('.', import.meta.url))
export const localApi = 'http://127.0.0.1:3101'

// Staff requests always use /api on the portal. Only the proxy sees the upstream.
export function resolveApiTarget(value = localApi) {
  const invalid = 'Set API_TARGET to ' + localApi + ' or an HTTPS origin without a path or credentials.'
  if (!URL.canParse(value)) throw new Error(invalid)
  const url = new URL(value)
  if (url.username || url.password || url.pathname !== '/' || url.search || url.hash ||
      !/^https?:\/\/[^/?#@\\\s]+\/?$/i.test(value)) throw new Error(invalid)
  if (url.origin === localApi || url.origin === 'http://localhost:3101') return localApi
  if (url.protocol !== 'https:') throw new Error(invalid)
  return url.origin
}

export function apiTarget(mode) {
  return resolveApiTarget(loadEnv(mode, frontend, 'API_TARGET').API_TARGET)
}

export function apiProxy(target) {
  return { '/api': { target, changeOrigin: true } }
}
