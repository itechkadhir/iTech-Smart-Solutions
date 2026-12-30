import assert from 'node:assert/strict'
import { setTimeout as pause } from 'node:timers/promises'
import { chromium } from 'playwright-core'
import { chooseTicketAction } from './ticketMenu.mjs'

// Keep one tab alive between samples. Count only calls within a single action,
// so reopening a dialog and intentionally fetching it again is not a duplicate.
export async function historyProbe(origin) {
  const browser = await chromium.launch({
    channel: 'chrome',
    args: ['--disable-background-networking', '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1'],
  })
  try {
    const page = await browser.newPage({ serviceWorkers: 'block' })
    page.setDefaultTimeout(15000)
    const cdp = await page.context().newCDPSession(page)
    await cdp.send('Performance.enable')
    const calls = new Map()
    let errors = 0
    let requests = 0
    const requestsByPath = {}
    const pending = new Set()
    let last = 0
    page.on('requestfinished', (r) => pending.delete(r))
    page.on('requestfailed', (r) => {
      if (pending.delete(r)) errors++
    })
    async function settle() {
      // Give the delayed list refresh after closing time to start before counting calls.
      last = performance.now()
      const deadline = performance.now() + 15000
      do {
        await pause(50)
        assert.ok(performance.now() < deadline, 'Browser API did not settle')
      } while (pending.size || performance.now() - last < 250)
    }
    page.on('pageerror', () => {
      errors++
    })
    page.on('response', (response) => {
      if (response.url().includes('/api/') && response.status() >= 400) errors++
    })
    await page.route('**/*', (route) => {
      const request = route.request()
      const url = new URL(request.url())
      if (url.origin !== origin) return route.abort()
      if (url.pathname.startsWith('/api/')) {
        last = performance.now()
        requests++
        requestsByPath[url.pathname] = (requestsByPath[url.pathname] ?? 0) + 1
        pending.add(request)
        const key = [request.method(), url.pathname, url.search, request.postData()].join('|')
        calls.set(key, (calls.get(key) ?? 0) + 1)
      }
      return route.continue()
    })
    await page.goto(origin + '/#tickets')
    const id = 'iTSS2026-2027/000001SA'
    const button = page.getByLabel('Actions for ticket ' + id, { exact: true }).first()
    await page.locator('.ticket-rows article').first().waitFor()
    await settle()
    await page.getByRole('searchbox', { name: 'Search ticket history' }).fill(id)
    await button.waitFor()
    await settle()
    const dialog = page.locator('dialog.ticket-history')
    return {
      close: () => browser.close(),
      async run(cycles) {
        let duplicates = 0
        const totals = {}
        for (let i = 0; i < cycles; i++) {
          calls.clear()
          await chooseTicketAction(page, id, 'View Tickets')
          await dialog.getByRole('group', { name: 'Status for ' + id, exact: true }).waitFor()
          await settle()
          await dialog.getByLabel('Close history', { exact: true }).click()
          await dialog.waitFor({ state: 'detached' })
          await button.waitFor()
          await settle()
          for (const [key, count] of calls) {
            const path = key.split('|')[1]
            totals[path] = (totals[path] ?? 0) + count
            duplicates += count - 1
          }
        }
        assert.equal(totals['/api/tickets/history'], cycles)
        await cdp.send('HeapProfiler.collectGarbage')
        const { metrics } = await cdp.send('Performance.getMetrics')
        const read = (name) => metrics.find((m) => m.name === name).value
        return {
          cycles,
          calls: totals,
          duplicates,
          errors,
          requests,
          requestsByPath: { ...requestsByPath },
          heapMiB: Math.round(read('JSHeapUsedSize') / 104857.6) / 10,
          nodes: read('Nodes'),
          listeners: read('JSEventListeners'),
          elements: await page.locator('*').count(),
        }
      },
    }
  } catch (error) {
    await browser.close()
    throw error
  }
}
