import assert from 'node:assert/strict'
import { migrateQuotationLinks } from '../../backend/quotationLinkMigration.js'
import { chromium } from 'playwright-core'
import { stage, grantTeamTables } from './stage.mjs'
import { migrate } from '../../backend/tc/migration.mjs'
import { newQuotation } from '../../frontend/src/quotation.js'

await stage(async ({ admin, host, serve, hostPool, featurePool }) => {
  assert.equal((await admin.query('SELECT DATABASE() db'))[0][0].db, 'synthetic')
  await migrate(admin, { enabled: true })
  await grantTeamTables(admin)
  const { origin } = await serve(url => host.team(hostPool, { pool: featurePool, port: new URL(url).port }))
  const api = async (path, method = 'GET', body, status = 200) => {
    const response = await fetch(origin + '/api/' + path, {
      method, body: JSON.stringify(body), headers: { 'Content-Type': 'application/json' },
    })
    const data = response.status === 204 ? null : await response.json()
    assert.equal(response.status, status, method + ' ' + path + ' ' + data?.error)
    return data
  }
  const sample = 'iTSS2026-2027/0099SE'
  const route = id => 'tickets/' + encodeURIComponent(id)
  const preview = id => api(route(id) + '/delete-impact')
  const remove = (id, body, status) => api(route(id), 'DELETE', body, status)
  const create = id => api('tickets', 'POST', { id, name: 'Test register', requestType: 'Project' }, 201)
  await create('empty')
  const clean = await preview('empty')
  assert.equal(clean.action, 'delete')
  await remove('empty', clean, 204)
  await api(route('empty'), 'GET', undefined, 404)

  const documents = [
    ['ticket_signatures', 'signatures', "(ticketId,strokes,signedAt,consentVersion,customerHash,summaryHash) VALUES (?,'[]',NOW(),1,REPEAT('a',32),REPEAT('b',32))"],
    ['ticket_engineer_signatures', 'signatures', "VALUES (?,REPEAT('a',64),'{}')"],
    ['ticket_approvals', 'approvals', "(ticketId,reviewHash,expiresAt,signedAt,strokes) VALUES (?,REPEAT('a',32),NOW(),NOW(),'[]')"],
    ['service_reports', 'reports', "(ticketId, details) VALUES (?, '{}')"],
    ['amc_contracts', 'contracts', "VALUES (?,UUID(),UUID(),'{}',X'25504446')"],
    ['product_receipts', 'receipts', "VALUES (?,UUID(),UUID(),'{}',X'25504446',NULL)"],
    ['delivery_challans', 'challans', "VALUES (?,UUID(),UUID(),'{}',X'25504446')"],
    ['project_delivery_challans', 'challans', "(id,ticketId,challanNo,revision,details,signedPdf) VALUES (UUID(),?,UUID(),UUID(),'{}',X'25504446')"],
  ]
  for (const [table, kind, sql] of documents) {
    const id = 'with-' + table
    await create(id)
    const stale = await preview(id)
    await admin.execute('INSERT INTO ' + table + ' ' + sql, [id])
    const snapshot = async () => (await admin.query('SELECT * FROM ?? WHERE ticketId=?', [table, id]))[0]
    const before = await snapshot()
    await remove(id, stale, 409)
    await remove(id, {}, 409)
    const review = await preview(id)
    assert.equal(review.action, 'archive')
    assert.equal(review.counts[kind], 1)
    await remove(id, review, 204)
    await remove(id, review, 404)
    assert.deepEqual(await snapshot(), before)
    assert.equal((await admin.execute('SELECT archivedAt IS NOT NULL AS ok FROM tickets WHERE id=?', [id]))[0][0].ok, 1)
  }
  console.log('PASS normal deletion, stale previews, all eight protected relationships, byte preservation and repeat attempts')

  const saved = await create('quoted')
  const draft = newQuotation()
  draft.name = saved.name
  draft.ticketId = saved.id
  draft.ticketCustomer = saved.customer
  Object.assign(draft.items[0], { name: 'Test item', price: '60' })
  const post = (quote, revision, status) => api('quotations', 'POST', { quote, revision }, status)
  await post(draft, 0, 201)
  const linked = await preview(saved.id)
  assert.equal(linked.counts.quotations, 1)
  await post({ ...draft, subject: 'Revision' }, 1, 200)
  await remove(saved.id, linked, 409)
  await remove(saved.id, await preview(saved.id), 204)
  await post({ ...draft, id: crypto.randomUUID(), number: 'new draft' }, 0, 409)
  const history = await api('quotations/history', 'POST', { ticketId: saved.id })
  assert.equal(history.total, 1)
  assert.equal(history.rows[0].quote.subject, 'Revision')

  await create('earlier')
  await admin.query("CREATE TABLE quotations (id INT, name TEXT, reference TEXT) COMMENT='itech.quotations.v1'")
  await admin.query("GRANT SELECT ON synthetic.quotations TO 'test_host'@'127.0.0.1'")
  await admin.query("INSERT INTO quotations VALUES (10,'Test register','earlier'),(20,'Other','earlier')")
  await migrateQuotationLinks(admin)
  assert.equal((await preview('earlier')).counts.quotations, 1)
  await api('quotations/legacy-10', 'DELETE', { revision: 0 }, 204)
  assert.equal((await preview('earlier')).action, 'delete')
  console.log('PASS quotation links, stale revisions, retained quotation, exact legacy matching and deleted shadows')

  await admin.execute(
    "INSERT INTO tickets (id,customer,name,contact,mobile,email,address,department,priority,requestType,product,brand,model,issue,date) VALUES (?,'','Fixture','','','','','IT','Normal','Project','','','','Demo',NOW())",
    [sample],
  )
  const browser = await chromium.launch({ executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe' })
  try {
    const page = await browser.newPage({ viewport: { width: 390, height: 844 } })
    page.setDefaultTimeout(10000)
    await page.goto(origin + '/#tickets')
    const open = async () => {
      await page.getByLabel('Actions for ticket ' + sample, { exact: true }).click()
      await page.getByRole('menuitem', { name: 'Delete' }).click()
    }
    const dialog = page.locator('dialog.delete-ticket')
    await open()
    await dialog.getByRole('button', { name: 'Delete ticket' }).waitFor()
    await admin.execute("INSERT INTO service_reports (ticketId,details) VALUES (?, '{}')", [sample])
    await dialog.getByRole('button', { name: 'Delete ticket' }).click()
    const archive = dialog.getByRole('button', { name: 'Archive ticket' })
    await archive.waitFor()
    assert.match(await dialog.innerText(), /1 service report/)
    await dialog.getByText('Cancel', { exact: true }).click()
    await open()
    await archive.click()
    await dialog.waitFor({ state: 'detached' })
    await page.getByLabel('Actions for ticket ' + sample, { exact: true }).waitFor({ state: 'detached' })
    assert.equal((await admin.execute('SELECT COUNT(*) AS n FROM service_reports WHERE ticketId=?', [sample]))[0][0].n, 1)
    await api(route(sample) + '/report', 'GET', undefined, 404)
    console.log('PASS mobile archive, encoded ticket number, concurrent document save, refreshed warning and cancellation')
  } finally {
    await browser.close()
  }
})
