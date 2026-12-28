import { chooseTicketAction } from './ticketMenu.mjs'
import { checkReportProductMenu } from './reportProductMenu.mjs'
import { approve, approveOnDevice, captureReportEmail, localSigning } from './agreements.mjs'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { stage, grantTeamTables } from './stage.mjs'
import { migrate } from '../../backend/tc/migration.mjs'
import { migrateProducts } from '../../backend/products/migration.js'
import { chromium } from 'playwright-core'

await stage(async ({ admin, host, serve, hostPool, featurePool }) => {
  await migrate(admin, { enabled: true })
  await grantTeamTables(admin)
  const signing = await localSigning(serve, hostPool)
  const { origin } = await serve((url) =>
    host.team(hostPool, {
      signatures: signing(url),
      pool: featurePool,
      port: new URL(url).port,
    }),
  )

  async function api(path, body, status = 200, method = body ? 'POST' : 'GET') {
    if (path === 'tickets' && method === 'POST' && (!body.requestType || body.requestType === 'Service request')) {
      const agreement = status === 400 ? 'invalid-product-fixture' : await approve(origin, body)
      body = { ...body, agreement }
    }
    const response = await fetch(origin + '/api/' + path, {
      method,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    })
    const data = status === 204 ? null : await response.json()
    assert.equal(response.status, status, path + ' ' + JSON.stringify(data?.error))
    if (status >= 400) assert.doesNotMatch(data?.error ?? '', /\bcategor(?:y|ies)\b/i)
    return data
  }

  const expected = JSON.parse(readFileSync('../backend/products/catalog.json', 'utf8'))
  const { products } = await api('products')
  assert.equal(products.length, 142)
  for (const row of products) assert.deepEqual(Object.keys(row).sort(), ['id', 'name'])
  const masterRows = (await api('products?view=master')).products
  const coded = masterRows.filter((p) => p.classificationCode)
  assert.equal(coded.length, 141)
  assert.equal(new Set(coded.map((p) => p.classificationCode)).size, 76)
  assert.equal(coded.filter((p) => p.classificationType === 'HSN').length, 140)
  const lookup = (name) => masterRows.find((p) => p.name === name)
  assert.equal(lookup('Wireless Keyboard').classificationCode, null)
  assert.equal(lookup('Wireless Keyboard and Mouse Combo').classificationCode, '84716040')
  assert.equal(lookup('DC Power Connector').classificationCode, '8536')
  assert.equal(lookup('Wi-Fi Extender').classificationCode, '851762')
  assert.equal(lookup('Biometric Device Software License').classificationType, null)
  assert.equal(lookup('Biometric Device Software License').classificationCode, '997331')
  const laptop = lookup('Laptop')
  await api('products/' + laptop.id, {
    ...laptop, active: true, classificationCode: '0000', classificationType: 'SAC',
  }, 200, 'PUT')
  assert.equal((await api('products?view=master')).products.find((p) => p.id === laptop.id).classificationCode, '84713010')
  const monitor = lookup('Monitor')
  const monitorPath = 'products/' + monitor.id
  const edit = { name: monitor.name }
  for (const hsnCode of ['12345', 'ABC1', '123456789', null, 1234]) {
    await api(monitorPath, { ...edit, hsnCode }, 400, 'PUT')
  }
  const readMonitor = async () => (await api('products?view=master')).products.find(p => p.id === monitor.id)
  assert.equal((await readMonitor()).classificationCode, monitor.classificationCode)
  await api(monitorPath, { ...edit, hsnCode: '0012' }, 200, 'PUT')
  await migrateProducts(admin)
  assert.equal((await readMonitor()).classificationCode, '0012')
  await api(monitorPath, { ...edit, hsnCode: '' }, 200, 'PUT')
  await migrateProducts(admin)
  const cleared = await readMonitor()
  assert.equal(cleared.classificationCode, null)
  assert.equal(cleared.classificationType, null)
  console.log('PASS HSN edits, clearing, validation and import rerun')
  assert.deepEqual(products.map(p => p.name), expected.map(p => p.name))
  await admin.query(`
    INSERT INTO tickets
      (id, customer, name, contact, mobile, email, address, department, priority, requestType,
       product, brand, model, issue, date)
    VALUES ('old', '', 'A', '', '', '', '', '', 'Normal', 'Project', 'laptop', 'Old', 'X', '', NOW()),
           ('unknown', '', 'B', '', '', '', '', '', 'Normal', 'AMC', 'Off-catalog', 'Y', '', '', NOW())
  `)
  const flat = await api('tickets/unknown')
  assert.equal(flat.products[0].product, 'Off-catalog')
  assert.equal(flat.products[0].brand, 'Y')
  await migrateProducts(admin)
  const snapshot = async () => Promise.all(
    ['products', 'tickets', 'ticket_products', 'ticket_product_serials'].map(
      async table => (await admin.query('SELECT * FROM ?? ORDER BY 1', [table]))[0],
    ),
  )
  await admin.query("INSERT INTO ticket_product_serials SELECT id, 1, 'S1' FROM ticket_products WHERE ticketId='old'")
  const before = await snapshot()
  await assert.rejects(
    admin.query("INSERT INTO products (name,description,displayOrder) VALUES ('Laptop','',0)"),
    { code: 'ER_DUP_ENTRY' },
  )
  await admin.query('RENAME TABLE products TO previous_catalog')
  try {
    await assert.rejects(migrateProducts(admin), /catalog upgrade/)
  } finally {
    await admin.query('RENAME TABLE previous_catalog TO products')
  }
  await migrateProducts(admin)
  assert.deepEqual(await snapshot(), before)
  console.log('PASS duplicate guard and repeat upgrade preserving catalog, ticket lines and serials')
  assert.deepEqual(await migrateProducts(admin), [{ product: 'Off-catalog', tickets: 1 }])
  const old = await api('tickets/old')
  assert.equal(old.products.length, 1)
  assert.equal(old.products[0].productId, products.find((p) => p.name === 'Laptop').id)
  const unknown = await api('tickets/unknown')
  assert.equal(unknown.products[0].productId, null)
  await api('tickets/unknown', { ...unknown, issue: 'Updated' }, 200, 'PUT')
  assert.equal((await api('tickets/unknown')).products[0].product, 'Off-catalog')
  console.log(
    'PASS all catalog entries, idempotent seed, historical matches and unmatched products',
  )

  const master = { name: 'Fixture', active: true, displayOrder: 20 }
  const tool = await api('products', { ...master, name: 'Utility' }, 201)
  assert.ok((await api('products')).products.some(p => p.id === tool.id))
  await api('products/' + tool.id, {}, 204, 'DELETE')
  assert.deepEqual(await api('products'), { products })
  const item = { ...master, name: 'Fixture device' }
  for (const hsnCode of ['123', '12345', '1234567', '123456789', 'AB12', 1234]) {
    await api('products', { ...item, hsnCode }, 400)
  }
  const fixtureProduct = await api('products', item, 201)
  await api('products', item, 409)
  const first = { productId: fixtureProduct.id, quantity: 2, serials: ['A', 'B'] }
  const second = { ...first, brand: 'Other', model: 'Alt', serials: [], problem: 'Screen' }
  const third = { productId: products[0].id, quantity: 1 }
  const ticket = {
    id: 'job',
    products: [first, second, third],
    requestType: 'Service request',
  }
  for (const invalid of [
    { quantity: 0 },
    { quantity: -1 },
    { quantity: 1.5 },
    { quantity: '2' },
    { productId: 999999 },
    { productId: -1 },
    { serials: ['1', '2', '3'] },
    { productId: null },
  ]) {
    await api('tickets', { ...ticket, products: [third, { ...first, ...invalid }] }, 400)
  }
  await api('tickets/job', undefined, 404)
  await api('tickets', { ...ticket, id: 'empty', products: [] }, 201)
  const blank = await api('tickets/empty')
  assert.equal(blank.approximateServiceCharge, null)
  assert.equal(blank.advanceAmount, null)
  for (const invalid of ['-1', '0.001', '10000000000', '1e4']) {
    await api('tickets/empty', { advanceAmount: invalid }, 400, 'PUT')
  }
  await api('tickets/empty', { approximateServiceCharge: '125.5', advanceAmount: '0' }, 200, 'PUT')
  await api('tickets/empty', { issue: 'Older client' }, 200, 'PUT')
  const preserved = await api('tickets/empty')
  assert.equal(preserved.approximateServiceCharge, '125.50')
  assert.equal(preserved.advanceAmount, '0.00')
  await api('tickets/empty', { advanceAmount: '' }, 200, 'PUT')
  assert.equal((await api('tickets/empty')).advanceAmount, null)
  console.log('PASS optional ticket amounts, invalid values, zero, clearing and older client edits')
  const custom = { product: 'Special order', quantity: 1 }
  await api('tickets', { ...ticket, id: 'manual-call', products: [custom] }, 201)
  assert.equal((await api('tickets/manual-call')).products[0].product, custom.product)
  const sale = { id: 'past-sale', requestType: 'Product sales' }
  for (const product of [' ', 'x'.repeat(256), 123]) {
    await api('tickets', { ...sale, products: [{ ...custom, product }] }, 400)
  }
  await api('tickets', { ...sale, products: [third] }, 201)
  const previousSale = await api('tickets/past-sale')
  await api('tickets/past-sale', { ...sale, products: previousSale.products }, 200, 'PUT')
  const retainedSale = await api('tickets/past-sale')
  assert.deepEqual(retainedSale.products, previousSale.products)
  await api('tickets/past-sale', {
    ...sale, products: [{ ...custom, id: previousSale.products[0].id }],
  }, 200, 'PUT')
  const renamed = await api('tickets/past-sale')
  assert.equal(renamed.products[0].product, custom.product)
  assert.equal(renamed.products[0].productId, null)
  assert.ok(!('categoryId' in renamed.products[0]))
  await api('tickets', ticket, 201)
  const saved = await api('tickets/job')
  assert.deepEqual(
    saved.products.map((p) => p.product),
    [item.name, item.name, products[0].name],
  )
  assert.deepEqual(saved.products[0].serials, first.serials)
  assert.equal(saved.products[1].problem, 'Screen')
  await api('tickets/job', { id: 'job', issue: 'Legacy edit' }, 200, 'PUT')
  assert.deepEqual((await api('tickets/job')).products, saved.products)
  await api('products/' + fixtureProduct.id, { ...item, name: 'New name', active: false }, 200, 'PUT')
  assert.ok(!(await api('products')).products.some((p) => p.id === fixtureProduct.id))
  await api('tickets', { ...ticket, id: 'inactive' }, 400)
  await api('tickets', { ...ticket, id: 'forged', products: saved.products }, 400)
  saved.products.splice(1, 1)
  saved.products[0].brand = 'Changed'
  await api('tickets/job', { ...saved, id: 'renamed' }, 200, 'PUT')
  const edited = await api('tickets/renamed')
  assert.deepEqual(edited.products, saved.products)
  await admin.query(`CREATE TRIGGER reject_serial BEFORE INSERT ON ticket_product_serials
    FOR EACH ROW SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'fixture'`)
  try {
    await api('tickets', { id: 'broken', products: [{ ...third, serials: ['123'] }] }, 503)
    await api('tickets/broken', undefined, 404)
    await api(
      'tickets/renamed',
      {
        ...edited,
        issue: 'Should roll back',
        products: [{ ...edited.products[0], serials: ['xyz'] }],
      },
      503,
      'PUT',
    )
    assert.deepEqual(await api('tickets/renamed'), edited)
  } finally {
    await admin.query('DROP TRIGGER reject_serial')
  }
  const signatureIds = async () => (await admin.query(
    "SELECT ticketId FROM ticket_signatures WHERE ticketId IN ('job','renamed','broken')",
  ))[0].map(row => row.ticketId)
  assert.deepEqual(await signatureIds(), ['renamed'])
  await api('tickets/renamed', {}, 204, 'DELETE')
  assert.deepEqual(await signatureIds(), [])
  assert.deepEqual((await admin.query('SELECT * FROM ticket_product_serials'))[0], before[3])
  const seeded = products.find((p) => p.name === 'Monitor')
  await api(
    'products/' + seeded.id,
    {
      ...master,
      name: 'Renamed monitor',
      active: false,
    },
    200,
    'PUT',
  )
  await migrateProducts(admin)
  const refreshed = await api('products?view=master')
  assert.equal(refreshed.products.length, 143)
  assert.equal(refreshed.products.find((p) => p.id === seeded.id).active, 0)
  assert.ok(!refreshed.products.some((p) => p.name === 'Monitor'))
  for (const hsnCode of ['0012', '001234', '00123456']) {
    const { id } = await api('products', { ...item, name: 'Fixture ' + hsnCode, hsnCode }, 201)
    const entry = (await api('products?view=master')).products.find(p => p.id === id)
    assert.equal(entry.classificationCode, hsnCode)
    assert.equal(entry.classificationType, 'HSN')
  }
  const hidden = { active: false, description: 'Keep this', displayOrder: 31 }
  await api('products/' + fixtureProduct.id, { ...item, ...hidden }, 200, 'PUT')
  await api('products/' + fixtureProduct.id, {
    name: 'Updated device', hsnCode: '010101',
  }, 200, 'PUT')
  const updated = await api('products?view=master')
  const device = updated.products.find(p => p.id === fixtureProduct.id)
  assert.equal(device.classificationCode, '010101')
  assert.equal(device.active, 0)
  assert.equal(device.displayOrder, 31)
  assert.equal(device.description, 'Keep this')
  assert.ok((await api('products')).products.every(p => !Object.hasOwn(p, 'classificationCode')))
  console.log('PASS master CRUD, HSN validation, snapshots, serials, job rename, rollback and cascade')

  const remove = (path, status = 204) => api(path, {}, status, 'DELETE')
  const deviceData = { ...master, name: 'Saved device' }
  const deviceId = (await api('products', deviceData, 201)).id
  const productPath = 'products/' + deviceId
  const line = { productId: deviceId, quantity: 1, serials: ['TEST'] }
  await api('tickets', { id: 'retained', products: [line] }, 201)
  const original = await api('tickets/retained')
  await remove(productPath)
  await remove(productPath, 404)
  await api(productPath, deviceData, 404, 'PUT')
  assert.equal((await api('products', deviceData, 201)).id, deviceId)
  await remove(productPath)
  await api('tickets', { id: 'stale', products: [line] }, 400)
  await migrateProducts(admin)
  for (const endpoint of ['products', 'products?view=master']) {
    const catalog = await api(endpoint)
    assert.ok(!('categories' in catalog))
    assert.ok(!catalog.products.some(p => p.id === deviceId))
  }
  assert.deepEqual(await api('tickets/retained'), original)
  await api('tickets/retained', { ...original, issue: 'Changed' }, 200, 'PUT')
  assert.deepEqual((await api('tickets/retained')).products, original.products)
  await remove('products/' + monitor.id)
  await migrateProducts(admin)
  assert.ok(!(await api('products?view=master')).products.some(p => p.id === monitor.id))
  console.log('PASS safe deletion, stale requests, setup rerun and retained ticket history')

  for (const [name, executablePath, width] of [
    ['Desktop', 'C:/Program Files/Google/Chrome/Application/chrome.exe', 1440],
    ['Mobile', 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', 390],
  ]) {
    const browser = await chromium.launch({ executablePath })
    try {
      const mobile = name === 'Mobile'
      const context = await browser.newContext({
        viewport: { width, height: mobile ? 844 : 1050 },
        isMobile: mobile,
        hasTouch: mobile,
      })
      const page = await context.newPage()
      context.setDefaultTimeout(6000)
      const errors = []
      page.on('pageerror', (error) => errors.push(error.message))
      page.on('dialog', async (dialog) => {
        if (dialog.message() === 'Discard unsaved changes?') return dialog.accept()
        errors.push(dialog.message())
        await dialog.dismiss()
      })
      const button = (root, label) => root.getByRole('button', { name: label, exact: true })
      const field = (root, label) =>
        root.getByLabel(label, { exact: true }).filter({ visible: true })
      const item = 'Widget ' + name
      await page.goto(origin + '/#master-data')
      const masterPage = page.locator('.product-master')
      const dialog = page.locator('.master-dialog')
      const confirm = masterPage.locator('dialog.delete-customer')
      const trigger = label => button(masterPage, 'Actions for ' + label)
      async function choose(label, action) {
        if (mobile) await trigger(label).tap()
        else await trigger(label).click()
        const menu = masterPage.getByRole('menu')
        assert.deepEqual(await menu.getByRole('menuitem').allTextContents(), ['View Product', 'Edit', 'Delete'])
        assert.ok(await menu.evaluate(el => el.getBoundingClientRect().right <= window.innerWidth))
        await menu.getByRole('menuitem', { name: action, exact: true }).click()
      }
      const fields = () => dialog.locator('input, select, textarea').evaluateAll(
        controls => controls.map(control => control.name),
      )
      await masterPage.waitFor()
      assert.equal(await button(page, 'Product Categories').count(), 0)
      assert.equal(await button(masterPage, 'Add Category').count(), 0)
      const typeField = dialog.getByRole('combobox', { name: 'Type', exact: true })
      assert.equal(await masterPage.getByLabel('Filter products').count(), 0)
      assert.equal(await masterPage.locator('.history-title').getByText('All codes', { exact: true }).count(), 0)
      const productSearch = field(masterPage, 'Search products')
      const masterRowsUI = masterPage.locator('.master-record')
      await masterRowsUI.first().waitFor()
      assert.equal(await masterRowsUI.count(), 10)
      assert.ok(await masterPage.evaluate(el => el.scrollWidth <= el.clientWidth + 1))
      await button(masterPage, 'Next').click()
      assert.equal(await masterRowsUI.first().locator('.master-number').innerText(), '11')
      await field(masterPage, 'Sort products').selectOption('Name Z–A')
      assert.equal(await masterRowsUI.first().locator('.master-number').innerText(), '01')
      await button(masterPage, 'Grid view').click()
      assert.ok(await masterPage.evaluate(el => el.scrollWidth <= el.clientWidth + 1))
      await productSearch.fill('Wireless Keyboard')
      const view = masterPage.getByRole('dialog', { name: 'View Product' })
      await choose('Wireless Keyboard', 'View Product')
      await view.getByText('Not configured').waitFor()
      assert.equal(await view.getByText('Missing code', { exact: true }).count(), 0)
      assert.equal(await view.locator('input, select, textarea').count(), 0)
      assert.ok(await view.locator('.history-list').evaluate(el => el.scrollWidth <= el.clientWidth + 1))
      await view.locator('summary').click()
      assert.equal(await view.locator('.history-info').isVisible(), false)
      await button(view, 'Close').click()
      await view.waitFor({ state: 'hidden' })
      await productSearch.fill('')
      await button(masterPage, 'List view').click()
      await field(masterPage, 'Sort products').selectOption('Name A–Z')
      await productSearch.fill('84713010')
      await masterPage.locator('.master-record').nth(1).waitFor()
      assert.equal(await masterPage.locator('.master-record').count(), 2)
      await trigger('Laptop').press('ArrowUp')
      assert.equal(await masterPage.locator('[role=menuitem]:focus').innerText(), 'Delete')
      await page.keyboard.press('Escape')
      assert.ok(await trigger('Laptop').evaluate(el => el === document.activeElement))
      await choose('Laptop', 'View Product')
      await view.getByText('HSN 84713010', { exact: true }).waitFor()
      assert.equal(await view.getByText('With code', { exact: true }).count(), 0)
      assert.equal(await view.getByText(/^(Product status|Created|Last updated)$/).count(), 0)
      await page.keyboard.press('Escape')
      await view.waitFor({ state: 'hidden' })
      assert.equal(await productSearch.inputValue(), '84713010')
      await choose('Laptop', 'Edit')
      const code = field(dialog, 'HSN Code')
      assert.equal(await code.inputValue(), '84713010')
      assert.equal(await code.isEditable(), true)
      await code.fill('1234')
      await button(dialog, 'Cancel').click()
      await productSearch.fill('997331')
      await masterPage.getByText(/997331 .*confirm type/).waitFor()
      await productSearch.fill('Wireless Keyboard')
      await masterPage.getByText('Wireless Keyboard', { exact: true }).waitFor()
      await productSearch.fill('Laptop')
      await masterPage.getByText('Laptop', { exact: true }).waitFor()
      await productSearch.fill('')
      await button(masterPage, 'Add Product').click()
      assert.equal(await typeField.count(), 0)
      assert.ok(await field(dialog, 'Product Name').isEditable())
      const productName = name + ' general product'
      await field(dialog, 'Product Name').fill(productName)
      await button(dialog, 'Save changes').click()
      await dialog.waitFor({ state: 'detached' })
      await productSearch.fill(productName)
      await trigger(productName).waitFor()
      const catalog = await api('products?view=master')
      assert.ok(catalog.products.some(product => product.name === productName))
      await choose(productName, 'Delete')
      await button(confirm, 'Delete product').click()
      await masterPage.getByText('No matches').waitFor()
      await productSearch.fill('')
      assert.equal(await masterPage.getByLabel('Filter by category').count(), 0)
      await button(masterPage, 'Add Product').click()
      assert.deepEqual(await fields(), ['name', 'hsnCode'])
      await field(dialog, 'Product Name').fill(item)
      const hsn = field(dialog, 'HSN Code')
      await hsn.fill('12345')
      assert.equal(await hsn.evaluate(input => input.checkValidity()), false)
      await hsn.fill(mobile ? '' : '00123456')
      assert.equal(await hsn.evaluate(input => input.checkValidity()), true)
      assert.ok(await dialog.evaluate(el => el.scrollWidth <= el.clientWidth))
      await button(dialog, 'Save changes').click()
      await dialog.waitFor({ state: 'detached' })
      await field(masterPage, 'Search products').fill('Widget')
      await choose(item, 'Edit')
      assert.deepEqual(await fields(), ['name', 'hsnCode'])
      assert.equal(await dialog.getByText(/(?:Category|Product) ID \d+|(?:Created|Updated) \d{4}/).count(), 0)
      assert.equal(await code.inputValue(), mobile ? '' : '00123456')
      await code.fill('001234')
      await button(dialog, 'Save changes').click()
      await masterPage.getByText('HSN 001234', { exact: true }).waitFor()
      await choose(item, 'Edit')
      assert.equal(await code.inputValue(), '001234')
      await code.fill('')
      await button(dialog, 'Save changes').click()
      await masterRowsUI.filter({ hasText: item }).getByText('—', { exact: true }).waitFor()
      await choose(item, 'Edit')
      assert.equal(await code.inputValue(), '')
      await button(dialog, 'Cancel').click()

      const job = 'Ticket-' + name
      const form = page.locator('dialog.new-ticket')
      await page.goto(origin + '/#new-ticket')
      const request = type => form.locator('[name=requestType]').selectOption(type)
      const serviceType = type => form.locator('[name=serviceType]').selectOption({ label: type })
      await form.getByLabel('Ticket Number').fill(job)
      await form.getByLabel('Email ID').fill('products@example.test')
      await form.getByLabel('Customer name').fill(name + ' fixture')
      await request('Service')
      await serviceType('On-Call Service')
      assert.deepEqual(await form.locator('[name=serviceType] option').allTextContents(),
        ['Select service type', 'On-Call Service', 'Warranty', 'AMC'])
      const rows = form.locator('.product-line')
      const first = rows.nth(0)
      const second = rows.nth(1)
      const product = row => row.getByRole('combobox', { name: /Product/i })
      const manualName = row => field(row, 'Product')
      const categoryFields = form.getByRole('combobox', { name: 'Product Category' })
      const valid = () => form.locator('form').evaluate(el => el.checkValidity())
      assert.equal(await product(first).count(), 0)
      await manualName(first).fill('Laptop')
      await request('Sales')
      assert.equal(await rows.count(), 0)
      const requirement = field(form, 'Customer Requirement')
      await requirement.fill('Sales draft')
      await request('Service')
      await serviceType('On-Call Service')
      assert.equal(await rows.count(), 1)
      assert.equal(await field(first, 'Quantity').inputValue(), '1')
      assert.equal(await manualName(first).inputValue(), 'Laptop')
      assert.deepEqual(await first.locator('.product-fields label').allTextContents(),
        ['Brand Name', 'Product', 'Model Number', 'Product Specification', 'Quantity'])
      await field(first, 'Brand Name').fill('Dell')
      await field(first, 'Model Number').fill('Latitude 5450')
      await field(first, 'Product Specification').fill('Screen flickers on startup')
      await field(first, 'Quantity').fill('1.5')
      assert.equal(await valid(), false)
      await field(first, 'Quantity').fill('1')
      await button(form, 'Add Product').click()
      assert.equal(await valid(), false)
      await manualName(second).fill('Laser Printer')
      await field(second, 'Quantity').fill('2')
      assert.equal(await form.getByLabel('Serial Number').count(), 0)
      await field(second, 'Brand Name').fill('HP')
      await field(second, 'Model Number').fill('LaserJet M1136')
      await button(form, 'Add Product').click()
      await button(rows.nth(2), 'Remove Product').click()
      assert.equal(await rows.count(), 2)
      assert.ok(await valid())
      assert.ok(
        await form.locator('.ticket-fields').evaluate((el) => el.scrollWidth <= el.clientWidth + 1),
      )
      await form.getByText('Total entries 2 · Total quantity 3').waitFor()
      const grid = await first
        .locator('.product-fields')
        .evaluate((el) => getComputedStyle(el).gridTemplateColumns.split(' ').length)
      assert.equal(grid, mobile ? 1 : 2)
      const columns = await form.locator('.create-body').evaluate(el =>
        getComputedStyle(el).gridTemplateColumns.split(' ').length,
      )
      assert.equal(columns, mobile ? 1 : 2)
      await form.locator('.product-details').evaluate((el) => el.scrollIntoView({ block: 'start' }))
      if (process.env.PRODUCT_SCREENSHOTS) {
        await page.evaluate(() => document.fonts.ready)
        await form.screenshot({
          path: process.env.PRODUCT_SCREENSHOTS + '/iTech-Product-Details-' + name + '.png',
        })
      }
      const estimate = form.getByLabel('Approximate service charge (₹)')
      const advance = form.getByLabel('Advance amount (₹)')
      await estimate.fill('-1')
      assert.equal(await valid(), false)
      await estimate.fill('950.50')
      await advance.fill('12.345')
      assert.equal(await valid(), false)
      await advance.fill('0')
      assert.equal(await valid(), true)
      await approveOnDevice(page, form)
      const creating = page.waitForRequest(request =>
        request.method() === 'POST' && request.url().endsWith('/api/tickets'),
      )
      await button(form, 'Create ticket').click()
      await form.waitFor({ state: 'detached' })
      assert.doesNotMatch((await creating).postData(), /"strokes"|"signature"|"ink"/)
      const record = await api('tickets/' + job)
      assert.doesNotMatch(JSON.stringify(record), /"strokes"|"signature"|"ink"/)
      assert.equal(record.products.length, 2)
      assert.deepEqual(record.products[1].serials, [])
      // Simulate an older On-Call ticket with previously recorded serials.
      await admin.query(
        "INSERT INTO ticket_product_serials (ticketProductId, unitNo, serialNumber) VALUES (?, 1, 'PR-001'), (?, 2, 'PR-002')",
        [record.products[1].id, record.products[1].id],
      )
      await chooseTicketAction(page, job, 'Edit')
      assert.equal(await form.locator('.create-body').evaluate(el =>
        getComputedStyle(el).gridTemplateColumns.split(' ').length,
      ), columns)
      assert.equal(await form.locator('.ticket-section.product-details .product-line').count(), 2)
      assert.equal(await form.locator('.ticket-schedule input[name="promisedDay"]').count(), 1)
      assert.ok(await form.locator('.ticket-fields').evaluate(el => el.scrollWidth <= el.clientWidth + 1))
      assert.equal(await estimate.inputValue(), '950.50')
      assert.equal(await advance.inputValue(), '0.00')
      await advance.fill('150.75')
      assert.equal(await product(first).count(), 0)
      assert.equal(await manualName(first).inputValue(), 'Laptop')
      assert.equal(await manualName(second).inputValue(), 'Laser Printer')
      assert.equal(await categoryFields.count(), 0)
      await manualName(first).fill('Custom laptop')
      await manualName(first).fill('Laptop')
      assert.equal(await form.getByLabel('Serial Number').count(), 0)
      await field(second, 'Quantity').fill('1')
      assert.equal(await valid(), false)
      await field(second, 'Quantity').fill('2')
      await button(form, 'Save changes').click()
      await form.waitFor({ state: 'detached' })
      await chooseTicketAction(page, job, 'View Tickets')
      const history = page.locator('dialog.ticket-history')
      await history.locator('.oc-view').waitFor()
      assert.deepEqual((await api('tickets/' + job)).products[1].serials, ['PR-001', 'PR-002'])
      assert.equal(await history.getByText('Serial number', { exact: true }).count(), 0)
      assert.equal(await history.getByText('PR-001, PR-002').count(), 0)
      await history.getByText('Laptop', { exact: true }).waitFor()
      assert.equal(await history.locator('[data-field="categoryName"]').count(), 0)
      assert.equal(await history.getByText('Product Category', { exact: true }).count(), 0)
      assert.equal(await history.locator('.oc-charges strong').nth(0).innerText(), '₹950.50')
      assert.equal(await history.locator('.oc-charges strong').nth(1).innerText(), '₹150.75')
      console.log('PASS', name, 'ticket amounts on device, creation, edit and history')
      const download = page.waitForEvent('download')
      await button(history, 'Export PDF').click()
      const file = await download
      assert.equal(file.suggestedFilename(), 'Ticket-' + job + '.pdf')
      const bytes = readFileSync(await file.path())
      assert.equal(bytes.subarray(0, 5).toString(), '%PDF-')
      assert.ok(!bytes.includes('/OpenAction'))
      await file.delete()

      // Capture both viewer documents without opening the operating system's print dialog.
      for (const action of ['Preview PDF', 'Print']) {
        await page.evaluate(() => {
          const originalOpen = window.open
          window.open = () => {
            window.open = originalOpen
            const viewer = { location: { replace(url) { this.href = url } } }
            window.ticketViewer = viewer
            return viewer
          }
        })
        await button(history, action).click()
        await page.waitForFunction(() => window.ticketViewer?.location.href)
        const result = await page.evaluate(async () => {
          const url = window.ticketViewer.location.href
          delete window.ticketViewer
          const pdf = await (await fetch(url)).text()
          URL.revokeObjectURL(url)
          return [pdf.startsWith('%PDF-'), pdf.includes('/OpenAction'), pdf.includes('/N /Print')]
        })
        assert.deepEqual(result, [true, action === 'Print', action === 'Print'])
      }
      assert.ok(await history.evaluate(el => el.scrollWidth <= el.clientWidth + 1))
      console.log('PASS', name, 'ticket PDF preview, download and print action')
      await button(history, 'Service Report').click()
      const report = page.locator('dialog.service-report')
      const service = report.getByRole('group', { name: 'Service charge' })
      const laptop = report.getByRole('group', { name: /Laptop Dell Latitude 5450 × 1/ })
      const printer = report.getByRole('group', { name: /Laser Printer HP LaserJet M1136 × 2/ })
      const charge = service.getByLabel('Charges (₹)', { exact: true })
      assert.equal(await charge.inputValue(), '950.50')
      await charge.fill('500')
      await service.getByLabel('SGST').selectOption('9')
      await service.getByLabel('CGST').selectOption('9')
      assert.equal(await service.getByLabel('Total incl. tax (₹)').inputValue(), '590.00')
      await laptop.getByLabel('Unit price (₹)').fill('100')
      const stateRate = laptop.getByLabel('SGST')
      const centralRate = laptop.getByLabel('CGST')
      await centralRate.selectOption('9')
      await stateRate.selectOption('18')
      assert.ok(await centralRate.isDisabled())
      assert.equal(await centralRate.inputValue(), '0')
      await stateRate.selectOption('0')
      await centralRate.selectOption('18')
      assert.ok(await stateRate.isDisabled())
      assert.equal(await laptop.getByLabel('Unit price incl. tax (₹)').inputValue(), '118.00')
      assert.equal(await report.getByLabel('1.18% tax').count(), 0)
      await printer.getByLabel('SGST').selectOption('9')
      assert.ok(await printer.getByLabel('CGST').isEnabled())
      await printer.getByLabel('Unit price incl. tax (₹)').fill('109.00')
      assert.equal(await printer.getByLabel('Unit price (₹)').inputValue(), '100.00')
      await printer.getByText('Product total ₹218.00', { exact: true }).waitFor()
      await report.getByText('Before tax ₹800.00', { exact: true }).waitFor()
      await report.getByText('Total amount ₹926.00', { exact: true }).waitFor()
      await report.getByText('Balance amount ₹775.25', { exact: true }).waitFor()
      assert.ok(await report.evaluate(el => el.scrollWidth <= el.clientWidth + 1))
      await button(report, 'Save Report').click()
      await report.getByText('Report saved', { exact: true }).waitFor()
      await button(report, 'Close').click()
      await button(history, 'Service Report').click()
      assert.equal(await charge.inputValue(), '500')
      assert.equal(await printer.getByLabel('Unit price incl. tax (₹)').inputValue(), '109.00')
      assert.ok(await stateRate.isDisabled())
      await report.getByText('Balance amount ₹775.25', { exact: true }).waitFor()
      await report.locator('.signature-section summary').click()
      await button(report, 'Sign on Device').click()
      const customerView = page.locator('dialog.device-review')
      await customerView.getByText('₹926.00', { exact: true }).waitFor()
      await customerView.getByText('Laser Printer HP LaserJet M1136', { exact: true }).waitFor()
      await button(customerView, 'Close').click()
      const token = await captureReportEmail(page, report.locator('.signature-section'))
      const remote = await context.newPage()
      try {
        await remote.goto(signing.customerOrigin + '/sign/#' + token)
        await button(remote, 'Review Service Report').click()
        await remote.getByText('₹926.00', { exact: true }).waitFor()
        await remote.getByText('₹775.25', { exact: true }).waitFor()
        await remote.getByText('Laser Printer HP LaserJet M1136', { exact: true }).waitFor()
      } finally {
        await remote.close()
      }
      await button(report, 'Revoke Signing Link').click()

      const originalTicket = await api('tickets/' + job)
      const add = button(report, 'Add Product')
      const additions = report.getByRole('group', { name: 'Additional product' })
      await add.click()
      const added = additions.first()
      await checkReportProductMenu(page, product(added))
      assert.ok(await button(report, 'Save Report').isDisabled())
      await product(added).fill('wireless key')
      const reportOption = added.getByRole('option', { name: 'Wireless Keyboard', exact: true })
      if (mobile) await reportOption.tap()
      else await reportOption.click()
      assert.equal(await product(added).inputValue(), 'Wireless Keyboard')
      await field(added, 'Quantity').fill('0')
      assert.ok(await button(report, 'Save Report').isDisabled())
      await field(added, 'Quantity').fill('2')
      await field(added, 'Unit price (₹)').fill('100')
      await added.getByLabel('SGST').selectOption('9')
      await added.getByLabel('CGST').selectOption('9')
      await add.click()
      await product(additions.last()).fill('Custom spare cable')
      await field(additions.last(), 'Unit price (₹)').fill('10')
      await report.getByText('Total amount ₹1,172.00', { exact: true }).waitFor()
      assert.ok(await report.evaluate(el => el.scrollWidth <= el.clientWidth + 1))
      await button(report, 'Save Report').click()
      await report.getByText('Report saved', { exact: true }).waitFor()
      await button(report, 'Close').click()
      await button(history, 'Service Report').click()
      await added.waitFor()
      assert.equal(await field(added, 'Quantity').inputValue(), '2')
      assert.equal(await product(additions.last()).inputValue(), 'Custom spare cable')
      await report.getByText('Balance amount ₹1,021.25', { exact: true }).waitFor()
      await report.locator('.signature-section summary').click()
      await button(report, 'Sign on Device').click()
      await customerView.getByText('Wireless Keyboard', { exact: true }).waitFor()
      await customerView.getByText('Custom spare cable', { exact: true }).waitFor()
      await button(customerView, 'Close').click()
      const link = await captureReportEmail(page, report.locator('.signature-section'))
      const review = await context.newPage()
      try {
        await review.goto(signing.customerOrigin + '/sign/#' + link)
        await button(review, 'Review Service Report').click()
        await review.getByText('Wireless Keyboard', { exact: true }).waitFor()
        await review.getByText('Custom spare cable', { exact: true }).waitFor()
        await review.getByText('₹1,021.25', { exact: true }).waitFor()
      } finally {
        await review.close()
      }
      await button(report, 'Revoke Signing Link').click()
      await button(added, 'Remove Product').click()
      await report.getByText('Total amount ₹936.00', { exact: true }).waitFor()
      assert.equal(await product(added).inputValue(), 'Custom spare cable')
      await button(report, 'Save Report').click()
      await report.getByText('Report saved', { exact: true }).waitFor()
      assert.deepEqual(await api('tickets/' + job), originalTicket)
      console.log('PASS', name, 'report-only catalog and custom products, removal, totals and review')
      await button(report, 'Close').click()
      const savedReport = await api('tickets/' + job + '/report')
      savedReport.pricing.products[0].quantity++
      await api('tickets/' + job + '/report', savedReport, 409, 'PUT')
      console.log('PASS', name, 'itemized pricing, reverse calculation, tax exclusions, persistence, review and quantity checks')
      const preview = history.locator('.signature-preview')
      await button(history, 'View signature').click()
      await preview.getByText('Customer e-signature').waitFor()
      assert.ok(await preview.locator('polyline').count() > 0)
      assert.equal(await preview.locator('button, input, canvas, a').count(), 0)
      await button(history, 'Close history').click()
      await history.waitFor({ state: 'detached' })
      await chooseTicketAction(page, job, 'View Tickets')
      await button(history, 'View signature').click()
      await preview.waitFor()
      const points = await preview.locator('polyline').first().getAttribute('points')
      const otherTab = await browser.newPage()
      try {
        await otherTab.goto(origin + '/#tickets')
        await chooseTicketAction(otherTab, job, 'View Tickets')
        const otherHistory = otherTab.locator('dialog.ticket-history')
        await otherHistory.getByText('Laser Printer', { exact: true }).waitFor()
        assert.equal(await otherHistory.getByText('Serial number', { exact: true }).count(), 0)
        await button(otherHistory, 'View signature').click()
        assert.equal(await otherHistory.locator('.signature-preview polyline').first().getAttribute('points'), points)
      } finally {
        await otherTab.close()
      }
      assert.ok(await preview.isVisible())
      await page.reload()
      await chooseTicketAction(page, job, 'View Tickets')
      await history.getByText('Laser Printer', { exact: true }).waitFor()
      assert.equal(await history.getByText('Serial number', { exact: true }).count(), 0)
      await button(history, 'View signature').click()
      assert.equal(await preview.locator('polyline').first().getAttribute('points'), points)
      console.log('PASS', name, 'read-only ticket signature persists across isolated browsers and reload')
      await button(history, 'Close history').click()
      await history.waitFor({ state: 'detached' })
      await page.goto(origin + '/#master-data')
      await field(masterPage, 'Search products').fill(item)
      await choose(item, 'Delete')
      await button(confirm, 'Cancel').click()
      await choose(item, 'Delete')
      await button(confirm, 'Delete product').click()
      await masterPage.getByText('No matches').waitFor()
      await page.goto(origin + '/#new-ticket')
      const option = label => field(form, label)
      const problem = option('Problem Reported By Customer')
      for (const type of ['Project', 'AMC', 'Warranty', 'Sales']) {
        const id = type + '-' + name
        const service = type === 'Warranty' || type === 'AMC'
        const issue = service ? problem : requirement
        const description = type + ' request\nTwo items, as discussed.'
        await option('Ticket Number').fill(id)
        await option('Customer name').fill(id)
        await request(service ? 'Service' : type)
        if (service) await serviceType(type)
        if (type === 'Warranty') {
          await option('Product name').fill('Warranty custom item')
          await option('Serial number').fill('W-01')
        }
        if (type === 'AMC') {
          await form.locator('[name=amcNumber]').fill('AMC-' + name)
          await form.locator('[name=amcExpiry]').fill('2030-03-31')
        }
        await issue.fill(description)
        assert.equal(await form.getByLabel('Acknowledge email').count(), 0)
        assert.equal(await rows.count(), 0)
        if (!service) {
          assert.equal(await problem.count(), 0)
          assert.equal(await form.locator('.ticket-request select').count(), 1)
          await request('Service')
          await serviceType('On-Call Service')
          await manualName(first).fill('Custom build')
          await problem.fill('Service only')
          await button(form, 'Add Product').click()
          await manualName(second).fill('Custom accessory')
          assert.ok(await valid())
          await request(type)
          assert.equal(await issue.inputValue(), description)
          assert.equal(await rows.count(), 0)
        }
        await button(form, 'Create ticket').click()
        await form.waitFor({ state: 'detached' })
        const manual = await api('tickets/' + id)
        assert.equal(manual.requestType, type === 'Sales' ? 'Product sales' : type)
        assert.equal(manual.issue, description)
        if (type === 'Warranty') {
          assert.equal(manual.products[0].product, 'Warranty custom item')
          assert.deepEqual(manual.products[0].serials, ['W-01'])
        } else {
          assert.deepEqual(manual.products ?? [], [])
          assert.equal(manual.product || '', '')
        }
        await chooseTicketAction(page, id, 'Edit')
        assert.equal(await issue.inputValue(), description)
        if (type === 'Warranty') assert.equal(await option('Serial number').inputValue(), 'W-01')
        await issue.fill(description + '\nUpdated')
        await button(form, 'Save changes').click()
        await form.waitFor({ state: 'detached' })
        assert.equal((await api('tickets/' + id)).issue, description + '\nUpdated')
        await chooseTicketAction(page, id, 'View Tickets')
        await history.locator('.oc-problem strong').waitFor()
        assert.equal(await history.locator('.oc-problem strong').textContent(), description + '\nUpdated')
        if (type === 'Warranty') await history.getByText('W-01', { exact: true }).waitFor()
        assert.equal(await history.getByRole('button', { name: 'Service Report', exact: true }).count(), Number(service))
        assert.equal(await history.getByRole('button', { name: 'View signature' }).count(), 0)
        await button(history, 'Close history').click()
        await history.waitFor({ state: 'detached' })
        if (type !== 'Sales') await page.goto(origin + '/#new-ticket')
      }
      const salesJob = 'Sales-' + name
      const sale = await api('tickets/' + salesJob)
      assert.ok(!(await api('products')).products.some(p => p.name === 'Custom build'))
      console.log('PASS', name, 'independent drafts, request fields, create, edit and read-only view')
      // Simulate another technician replacing the job while this tab remains open.
      await remove('tickets/' + salesJob)
      await api('tickets', { id: salesJob, name: sale.name, issue: 'Replacement ticket' }, 201)
      await chooseTicketAction(page, salesJob, 'View Tickets')
      await history.getByText('Replacement ticket').waitFor()
      await button(history, 'View signature').click()
      assert.equal(await preview.locator('polyline').getAttribute('points'), '10,40 70,90')
      await button(history, 'Close history').click()
      await history.waitFor({ state: 'detached' })
      console.log('PASS', name, 'reused job only shows its own signature')
      // The catalog picker now belongs to quotations. Sales tickets store typed requirements.
      await page.goto(origin + '/#quotation')
      await button(page, 'New Quotation').click()
      const quotation = page.locator('dialog.quotation-editor')
      const inputs = quotation.getByRole('combobox', { name: 'Product name', exact: true })
      const search = inputs.first()
      const results = quotation.getByRole('listbox', { name: 'Product name' })
      const select = async (input, query, label) => {
        await input.fill(query)
        const match = results.getByRole('option', { name: label, exact: true })
        if (mobile) await match.tap()
        else await match.click()
        assert.equal(await input.inputValue(), label)
      }
      await search.click()
      await results.getByRole('option', { name: 'Laser Printer', exact: true }).waitFor()
      await results.getByRole('option', { name: 'Tally Software', exact: true }).waitFor()
      assert.equal(await results.getByRole('option', { name: item, exact: true }).count(), 0)
      for (const term of ['ccTv', 'priNter']) {
        await search.fill(term)
        const expected = (await api('products')).products.filter(p => p.name.toLowerCase().includes(term.toLowerCase()))
        assert.ok(expected.length >= 5)
        assert.deepEqual((await results.getByRole('option').allTextContents()).sort(), expected.map(p => p.name).sort())
        await search.press('Escape')
        await results.waitFor({ state: 'hidden' })
      }
      await search.fill('')
      await search.pressSequentially('laptop bat')
      await search.press('ArrowDown')
      await search.press('Enter')
      assert.equal(await search.inputValue(), 'Laptop Battery')
      await select(search, 'lApT', 'Laptop')
      await select(search, 'tall', 'Tally Software')
      await button(quotation, 'Add Product').click()
      await select(inputs.nth(1), 'anti', 'Antivirus Software')
      await select(search, 'router', 'Router')
      assert.equal(await inputs.nth(1).inputValue(), 'Antivirus Software')
      assert.ok(await quotation.locator('.ticket-fields').evaluate(el => el.scrollWidth <= el.clientWidth + 1))
      assert.deepEqual(errors, [])
      console.log(
        'PASS',
        name,
        'master, search, unified catalog, mixed ticket, serials, edit, history and layout',
      )
    } finally {
      await browser.close()
    }
  }
})
