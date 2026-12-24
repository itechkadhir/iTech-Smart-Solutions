// Run from tc-review. Use synthetic data and an in-memory production build only.
import assert from 'node:assert/strict'
import { resolve } from 'node:path'
import { gzipSync } from 'node:zlib'
import { chromium } from 'playwright-core'
import { build } from '../../frontend/node_modules/vite/dist/node/index.js'
import { utils, write } from '../../frontend/node_modules/xlsx/xlsx.mjs'

const entry = resolve('../frontend/measure.js').replaceAll('\\', '/')
const bundle = await build({
  configFile: false, envFile: false, root: resolve('../frontend'), publicDir: false, logLevel: 'error',
  plugins: [{
    name: 'first-use-fixture',
    resolveId(id) { if (id === entry) return entry },
    load(id) {
      if (id === entry) return `
        import { reportPricing, pricedAmounts } from './src/reportPricing.js'
        import { workbookReader } from './src/workbookReader.js'
        window.fixture = { reportPricing, pricedAmounts, workbookReader, pdf: () => import('./src/reportPdf.js') }
      `
    },
  }],
  build: { write: false, rollupOptions: { input: entry } },
})
const files = new Map()
for (const item of bundle.output) {
  files.set('/' + item.fileName, Buffer.from(item.code ?? item.source))
  if (item.isEntry) files.set('/', Buffer.from('<script type="module" src="/' + item.fileName + '"></script>'))
}
const book = utils.book_new()
utils.book_append_sheet(book, utils.aoa_to_sheet([
  ['Name', 'Email', 'Mobile'],
  ...Array.from({ length: 5000 }, (_, i) => ['Example ' + i, i + '@example.test', String(i)]),
]), 'Customers')
files.set('/sample.xlsx', write(book, { type: 'buffer', bookType: 'xlsx' }))

async function measure(mode) {
  const browser = await chromium.launch({
    executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe',
    args: ['--js-flags=--max-old-space-size=128', '--enable-precise-memory-info'],
  })
  try {
    const page = await browser.newPage({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true })
    const session = await page.context().newCDPSession(page)
    await session.send('Emulation.setCPUThrottlingRate', { rate: 4 })
    const assets = new Set()
    await page.context().route('**/*', route => {
      const { origin, pathname } = new URL(route.request().url())
      if (origin !== 'https://lab.test' || !files.has(pathname)) return route.abort()
      if (pathname.endsWith('.js')) assets.add(pathname)
      return route.fulfill({ body: files.get(pathname), contentType: pathname === '/' ? 'text/html' : 'text/javascript' })
    })
    await page.goto('https://lab.test/')
    assert.ok(await page.evaluate(() => !!window.fixture))
    assert.ok(![...assets].some(path => /reportPdf|xlsx|workbook.worker/.test(path)))
    assets.clear()
    let peak = 0
    // A blocked renderer can delay sampling. This excludes worker and native memory.
    const sample = setInterval(async () => {
      const heap = await session.send('Runtime.getHeapUsage').catch(() => null)
      if (heap) peak = Math.max(peak, heap.usedSize)
    }, 40)
    const result = await page.evaluate(async kind => {
      const { reportPricing, pricedAmounts, workbookReader, pdf } = window.fixture
      const now = () => Math.round(performance.now())
      if (kind === 'xlsx') {
        const file = new File([await (await fetch('/sample.xlsx')).blob()], 'sample.xlsx')
        const start = now()
        const reader = workbookReader(file)
        try {
          const { sheet } = await reader.read()
          return { readMs: now() - start, rows: sheet.rows.length }
        } finally { reader.close() }
      }
      const ticket = {
        name: kind === 'latin' ? 'Customer' : 'Customer தமிழ் हिन्दी',
        products: [{ id: 1, product: 'Laptop', quantity: 1 }, { id: 2, product: 'Router', quantity: 2 }],
      }
      const report = { date: '2026-12-22', serial: 'LAB', charges: '500', includeGST: true, engineer: 'Example' }
      report.pricing = reportPricing(report, ticket.products)
      for (const line of report.pricing.products) line.price = '100'
      const amounts = pricedAmounts(report)
      const start = now()
      const { createReportPdf } = await pdf()
      const loaded = now()
      const doc = await createReportPdf(ticket, report, amounts)
      const prepared = now()
      const blob = await doc.getBlob()
      const finished = now()
      return { loadMs: loaded - start, prepareMs: prepared - loaded, blobMs: finished - prepared,
        renderMs: finished - loaded, coldExportMs: finished - start, bytes: blob.size }
    }, mode).finally(() => clearInterval(sample))
    peak = Math.max(peak, (await session.send('Runtime.getHeapUsage')).usedSize)
    if (mode === 'xlsx') {
      assert.equal(result.rows, 5001)
      assert.ok([...assets].some(path => path.includes('workbook.worker')))
    } else {
      assert.ok(result.bytes > 10000)
      for (const script of ['tamil', 'devanagari']) {
        assert.equal([...assets].some(path => path.includes(script)), mode === 'mixed', script)
      }
    }
    const gzipBytes = [...assets].reduce((sum, path) => sum + gzipSync(files.get(path)).length, 0)
    console.log(mode, result, { gzipBytes, sampledPageHeapMiB: +(peak / 1048576).toFixed(1) }, [...assets])
  } finally {
    await browser.close()
  }
}

for (const mode of ['latin', 'mixed', 'xlsx']) await measure(mode)

