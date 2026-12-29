import assert from 'node:assert/strict'
import { chromium } from 'playwright-core'
import { stage } from './stage.mjs'
import { chooseTicketAction } from './ticketMenu.mjs'
import { modules, ticketHistorySize } from '../../shared/recordOptions.mjs'

await stage(async ({ admin, host, serve, hostPool }) => {
  assert.equal((await admin.query('SELECT DATABASE() db'))[0][0].db, 'synthetic')
  const { origin } = await serve(() => host.before(hostPool))
  const number = i => 'iTSS2026-2027/' + String(i).padStart(4, '0') + 'PR'
  const rows = Array.from({ length: 16 }, (_, i) => [
    number(i),
    i < 9 ? 'C1' : i === 15 ? 'C2' : '',
    i === 9 ? 'id:C1' : null,
    'Sample', 'Customer', '9999999999', 'sample@example.test', 'Test address', 'IT',
    i % 3 ? 'Normal' : 'High', 'Project', '', '', '', 'Project ' + i,
    '2026-03-31 10:00:00', '2026-03-31 10:00:0' + Math.floor(i / 2),
    i % 2 ? 'Pending' : 'Completed', i === 0 ? '2026-04-01 10:00:00' : null,
  ])
  await admin.query(`INSERT INTO tickets
    (id,customer,historyKey,name,contact,mobile,email,address,department,priority,requestType,
     product,brand,model,issue,date,createdAt,status,archivedAt) VALUES ?`, [rows])
  const key = 'id:C1'
  const unlinked = JSON.stringify(['sample', 'email', 'sample@example.test'])
  async function read(params, expected = 200) {
    const response = await fetch(origin + '/api/tickets/history', {
      method: 'POST', headers: { 'Content-Type': 'application/json', origin },
      body: JSON.stringify(params),
    })
    assert.equal(response.status, expected)
    return response.json()
  }
  for (const group of [key, unlinked]) {
    for (const sort of Object.keys(modules.activity.sorts)) {
      const options = { key: group, sort, ...(sort === 'priority' && { statuses: ['Completed'] }) }
      const all = await read(options)
      if (!sort) assert.equal(all.length, group === key ? 9 : 5)
      for (const [index, { id }] of all.entries()) {
        const selected = await read({ ...options, selectedId: id, batch: 1 })
        const start = index - index % ticketHistorySize
        assert.equal(selected.batch, 1 + start / ticketHistorySize)
        assert.equal(selected.total, all.length)
        assert.deepEqual(selected.rows, all.slice(start, start + ticketHistorySize))
      }
    }
  }
  for (const id of [number(0), number(15), number(4).toLowerCase()]) {
    const selected = await read({ key, selectedId: id, batch: 1 })
    assert.equal(selected.batch, 1)
    assert.ok(!selected.rows.some(row => row.id === id))
  }
  await read({ key, selectedId: {}, batch: 1 }, 400)
  await read({ key, selectedId: number(5) }, 400)
  console.log('PASS selected ticket pages, all history orders, legacy links, filters and stale IDs')

  const browser = await chromium.launch({ channel: 'chrome' })
  try {
    const page = await browser.newPage()
    page.setDefaultTimeout(10000)
    const requests = []
    page.on('request', request => {
      if (request.url().endsWith('/api/tickets/history')) requests.push('history')
      if (request.url().endsWith('?view=history')) requests.push(decodeURIComponent(new URL(request.url()).pathname))
    })
    await page.goto(origin + '/#tickets')
    const dialog = page.locator('dialog.ticket-history')
    const pages = dialog.getByRole('navigation', { name: 'View Tickets pages' })
    const open = dialog.locator('details[open]')
    const search = page.getByRole('searchbox', { name: 'Search ticket history' })
    const all = await read({ key })
    for (const [layout, width, index] of [['List', 1280, 5], ['Grid', 375, 7]]) {
      await page.setViewportSize({ width, height: 700 })
      const selected = all[index].id
      await page.getByRole('button', { name: layout + ' view', exact: true }).click()
      await search.fill(selected)
      await page.locator('.ticket-rows article').first().waitFor()
      requests.length = 0
      await chooseTicketAction(page, selected, 'View Tickets')
      await open.getByRole('group', { name: 'Status for ' + selected, exact: true }).waitFor()
      assert.equal(await open.count(), 1)
      assert.deepEqual(requests, ['history', '/api/tickets/' + selected])
      assert.equal(await pages.locator('[aria-current=page]').innerText(), String(1 + Math.floor(index / ticketHistorySize)))
      assert.ok(await open.evaluate(entry => {
        const list = entry.parentElement.getBoundingClientRect()
        const summary = entry.querySelector('summary').getBoundingClientRect()
        return summary.top >= list.top - 1 && summary.bottom < list.bottom && entry.parentElement.scrollTop > 0
      }))
      await pages.getByRole('button', { name: 'Page 1', exact: true }).click()
      await open.getByRole('group', { name: 'Status for ' + all[0].id, exact: true }).waitFor()
      await dialog.getByLabel('Sort By', { exact: true }).selectOption('oldest')
      await open.getByRole('group', { name: 'Status for ' + number(1), exact: true }).waitFor()
      await dialog.getByLabel('Close history', { exact: true }).click()
      await dialog.waitFor({ state: 'detached' })
      assert.equal(await search.inputValue(), selected)
    }
    console.log('PASS exact search, list and grid selection, mobile scroll, single detail request and manual navigation')
  } finally {
    await browser.close()
  }
})
