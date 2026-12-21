import { mkdtempDisposable, readdir } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { build, createServer, preview } from '../frontend/node_modules/vite/dist/node/index.js'
import react from '../frontend/node_modules/@vitejs/plugin-react/dist/index.js'

function cacheAssets(files) {
  const paths = new Set(files.map((file) => '/assets/' + file))
  return {
    name: 'itech-local-assets',
    configurePreviewServer(server) {
      server.middlewares.use((req, res, next) => {
        if (paths.has(req.url.split('?')[0])) {
          res.setHeader('Cache-Control', 'public, max-age=31536000, immutable')
        }
        next()
      })
    },
  }
}

export async function startPortal(target, { dev = false, port = 5173 } = {}) {
  const config = {
    root: resolve('../frontend'),
    configFile: false,
    envDir: false,
    plugins: [react()],
    define: { 'import.meta.env.VITE_API_BASE': JSON.stringify('/api') },
  }
  const server = {
    host: '127.0.0.1',
    port,
    strictPort: true,
    proxy: { '/api': { target, changeOrigin: true } },
  }
  if (dev) {
    const vite = await createServer({ ...config, server })
    await vite.listen()
    return vite
  }

  // Use a private build directory so the launcher never overwrites frontend/dist.
  const output = await mkdtempDisposable(join(tmpdir(), 'itech-portal-'))
  try {
    const options = { outDir: output.path, emptyOutDir: false }
    await build({ ...config, build: options, logLevel: 'error' })
    const files = await readdir(join(output.path, 'assets'))
    return await preview({
      ...config,
      build: options,
      preview: server,
      plugins: [cacheAssets(files), {
        name: 'itech-local-cleanup',
        closePreviewServer: () => output.remove(),
      }],
    })
  } catch (error) {
    await output.remove()
    throw error
  }
}
