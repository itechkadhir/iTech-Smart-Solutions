import { openWorkbook } from './customerWorkbook.js'

// One reader per file. Only the selected worksheet crosses the worker boundary.
export function workbookReader(file) {
  let worker
  let fallback
  let disposed = false

  async function read(name) {
    if (!fallback && typeof Worker === 'function') {
      try {
        const first = !worker
        worker ??= new Worker(new URL('./workbook.worker.js', import.meta.url), {
          type: 'module',
        })
        return await new Promise((resolve, reject) => {
          worker.onmessage = (event) => resolve(event.data)
          worker.onerror = worker.onmessageerror = reject
          worker.postMessage(first ? { file } : { name })
        })
      } catch {
        worker?.terminate()
        if (disposed) return
      }
    }
    fallback ??= await openWorkbook(file)
    const selected = name ?? fallback.names[0]
    return { names: fallback.names, name: selected, sheet: fallback.sheet(selected) }
  }

  return {
    read,
    close() {
      disposed = true
      worker?.terminate()
    },
  }
}
