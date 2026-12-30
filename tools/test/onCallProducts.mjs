import assert from 'node:assert/strict'
import { chromium } from 'playwright-core'
import { stage } from './stage.mjs'

await stage(async ({ admin, host, serve, hostPool }) => {
  assert.equal((await admin.query('SELECT DATABASE() db'))[0][0].db, 'synthetic')
  const { origin } = await serve(() => host.before(hostPool, {}))
  await admin.query("INSERT INTO customers (customer,name,contact,mobile,whatsapp,email,address) VALUES ('C1','Sample One','Contact','9999999999','','test@example.test','Address')")
  await admin.query(`INSERT INTO products (name,department,description,displayOrder,active) VALUES
    ('Sample Laptop','IT','',1,1), ('Sample Camera','Security','',1,1),
    ('Sample Phone','Telecom','',1,1), ('Sample TV','Audio Video','',1,1),
    ('Retired','IT','',1,0)`)
  const catalog = async label => (await (await fetch(origin + '/api/products?ticketDepartment=' + encodeURIComponent(label))).json()).products
  assert.equal((await catalog('INTERCOM'))[0].name, 'Sample Phone')
  assert.equal((await catalog('AUDIO VIDEO AV'))[0].name, 'Sample TV')
  const browser = await chromium.launch({ channel: 'chrome', args: ['--disable-background-networking','--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1'] })
  try {
    const page = await browser.newPage()
    page.setDefaultTimeout(8000)
    page.on('pageerror', console.error)
    await page.goto(origin + '/#new-ticket')
    const form = page.locator('dialog.ticket-editor[open]')
    await form.getByLabel('Search customers').fill('Sample One')
    await form.getByLabel('Select customer Sample One').click()
    const department = async name => {
      await form.getByRole('button', { name: /^Department:/ }).click()
      await page.locator('.popup-options').getByRole('button', { name, exact: true }).click()
    }
    await department('SECURITY')
    await form.locator('[name=requestType]').selectOption('Service')
    const service = form.locator('[name=serviceType]')
    await service.selectOption('Service request')
    const products = form.getByRole('combobox', { name: 'Product', exact: true })
    await products.first().fill('cam')
    await form.getByRole('option', { name: 'Sample Camera' }).click()
    await service.selectOption('Warranty')
    await department('IT')
    await service.selectOption('Service request')
    assert.equal(await products.first().inputValue(), '')
    await products.first().fill('lap')
    await form.getByRole('option', { name: 'Sample Laptop' }).click()
    await form.getByText('Add Product', { exact: true }).click()
    await products.nth(1).click()
    assert.deepEqual(await form.locator('.product-search [role=option]').allTextContents(), ['Sample Laptop'])
    await products.nth(1).fill('New Device')
    await form.getByLabel('Brand Name').nth(1).fill('Demo brand')
    await form.getByLabel('Problem Reported By Customer').fill('Test issue')
    assert.equal((await catalog('IT')).length, 1)
    for (const width of [360, 1280]) {
      await page.setViewportSize({ width, height: 800 })
      assert.ok(await form.locator('.ticket-fields').evaluate(e => e.scrollWidth <= e.clientWidth + 1))
    }
    const saved = page.waitForResponse(r => r.url().endsWith('/api/tickets') && r.request().method() === 'POST')
    await form.getByText('Create ticket', { exact: true }).click()
    const response = await saved
    assert.equal(response.status(), 201, await response.text())
    const ticket = await response.json()
    const stored = await catalog('IT')
    assert.equal(stored.length, 2)
    assert.equal(stored.find(p => p.name === 'New Device').brand, 'Demo brand')
    const [lines] = await admin.execute('SELECT productId, product FROM ticket_products WHERE ticketId = ?', [ticket.id])
    assert.equal(lines.length, 2)
    for (const line of lines) assert.equal(line.productId, stored.find(item => item.name === line.product).id)
    const post = (products, department = 'IT') => fetch(origin + '/api/tickets', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ customer: 'C1', name: 'Sample One', requestType: 'Service request', department,
        products: products.map(item => ({ ...item, quantity: 1 })) }),
    })
    assert.equal((await post([{ product: ' new device ' }, { product: 'NEW DEVICE' }])).status, 201)
    assert.equal((await catalog('IT')).length, 2)
    assert.equal((await post([{ product: 'New Device' }], 'SECURITY')).status, 201)
    assert.equal((await catalog('SECURITY')).length, 2)
    assert.equal((await post([{ product: 'Discarded' }, { product: 'Retired' }])).status, 409)
    assert.equal((await catalog('IT')).length, 2)
    assert.equal((await post([{ productId: (await catalog('SECURITY'))[0].id }])).status, 400)
    console.log('PASS on-call department search, draft switch, responsive layout, master links, reuse, isolation and rollback')
  } finally {
    await browser.close()
  }
})
