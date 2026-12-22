import { chooseTicketAction } from './ticketMenu.mjs'
import { approve, approveForm, approveOnDevice, captureReportEmail, localSigning } from './agreements.mjs'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { stage, grantTeamTables } from './stage.mjs'
import { migrate } from '../../backend/tc/migration.mjs'
import { migrateCategoryTypes, migrateProducts } from '../../backend/products/migration.js'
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
    if (path === 'tickets' && method === 'POST' &&
        (!body.requestType || body.requestType === 'Service request')) {
      const agreement = status === 400 ? 'invalid-product-fixture' : await approve(origin, body)
      body = { ...body, agreement }
    }
    const headers = { 'Content-Type': 'application/json' }
    if (/^tickets\/[^/]+$/.test(path) && ['PUT', 'DELETE'].includes(method)) {
      headers['X-Record-Version'] = (await api(path)).editVersion
    }
    if (path.endsWith('/report') && method === 'PUT') {
      const current = await fetch(origin + '/api/' + path)
      headers['X-Record-Version'] = current.headers.get('X-Record-Version')
    }
    const response = await fetch(origin + '/api/' + path, {
      method,
      headers,
      body: JSON.stringify(body),
    })
    const data = status === 204 ? null : await response.json()
    assert.equal(response.status, status, path + ' ' + JSON.stringify(data?.error))
    return data
  }

  const expected = JSON.parse(readFileSync('../backend/products/catalog.json', 'utf8'))
  const { categories, products } = await api('products')
  assert.equal(categories.length, 12)
  assert.equal(products.length, 142)
  assert.ok(products.every((p) => !Object.hasOwn(p, 'classificationCode')))
  const software = await api('products?type=Software')
  const hardware = await api('products?type=Hardware')
  assert.deepEqual(software.categories.map(c => c.name), ['Software & Licenses'])
  assert.deepEqual(software.products.map(p => p.name), expected['Software & Licenses'])
  const softwareId = software.categories[0].id
  assert.deepEqual(hardware.categories, categories.filter(c => c.id !== softwareId))
  assert.deepEqual(hardware.products, products.filter(p => p.categoryId !== softwareId))
  assert.ok(hardware.products.some(p => p.name === 'Biometric Device Software License'))
  assert.deepEqual(await api('products?type=None'), { categories, products })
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
  await api('products/types/' + laptop.id, {
    ...laptop, active: true, classificationCode: '0000', classificationType: 'SAC',
  }, 200, 'PUT')
  assert.equal((await api('products?view=master')).products.find((p) => p.id === laptop.id).classificationCode, '84713010')
  const monitor = lookup('Monitor')
  const monitorPath = 'products/types/' + monitor.id
  const edit = { name: monitor.name, categoryId: monitor.categoryId }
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
  assert.deepEqual(
    categories.map((c) => c.name),
    Object.keys(expected),
  )
  for (const category of categories) {
    const names = products.filter((p) => p.categoryId === category.id).map((p) => p.name)
    assert.deepEqual(names, expected[category.name])
  }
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
  // Simulate an upgrade from the old name-based grouping and verify a safe rerun.
  await admin.query('UPDATE product_categories SET categoryType = NULL')
  await migrateCategoryTypes(admin)
  assert.deepEqual(await api('products?type=Software'), software)
  assert.deepEqual(await api('products?type=Hardware'), hardware)
  await api('products/categories', { ...master, categoryType: 'None' }, 400)
  const tools = await api('products/categories', {
    ...master, name: 'Utilities', categoryType: 'Software',
  }, 201)
  const utility = { ...master, name: 'Utility', categoryId: tools.id }
  await api('products/types', { ...utility, categoryType: 'Hardware' }, 400)
  const tool = await api('products/types', { ...utility, categoryType: 'Software' }, 201)
  await api('products/categories/' + tools.id, { name: 'Tools' }, 200, 'PUT')
  await migrateCategoryTypes(admin)
  const updatedSoftware = await api('products?type=Software')
  assert.ok(updatedSoftware.categories.some(row => row.id === tools.id && row.name === 'Tools'))
  assert.ok(updatedSoftware.products.some(row => row.id === tool.id))
  assert.deepEqual(await api('products?type=Hardware'), hardware)
  await api('products/types/' + tool.id, {}, 204, 'DELETE')
  await api('products/categories/' + tools.id, {}, 204, 'DELETE')
  assert.deepEqual(await api('products?type=Software'), software)
  console.log('PASS category type upgrade, software creation, product validation and rename stability')

  const category = await api('products/categories', master, 201)
  await api('products/categories', { ...master, name: 'fixture ' }, 409)
  const item = { ...master, name: 'Fixture device', categoryId: category.id }
  for (const hsnCode of ['123', '12345', '1234567', '123456789', 'AB12', 1234]) {
    await api('products/types', { ...item, hsnCode }, 400)
  }
  const type = await api('products/types', item, 201)
  await api('products/types', item, 409)
  await api('products/types', { ...item, categoryId: 999999 }, 400)
  const first = { productId: type.id, categoryId: category.id, quantity: 2, serials: ['A', 'B'] }
  const second = { ...first, brand: 'Other', model: 'Alt', serials: [], problem: 'Screen' }
  const third = { productId: products[0].id, categoryId: categories[0].id, quantity: 1 }
  const ticket = {
    id: 'job',
    products: [first, second, third],
    requestType: 'Product sales',
    serviceCategory: 'Hardware',
  }
  for (const invalid of [
    { quantity: 0 },
    { quantity: -1 },
    { quantity: 1.5 },
    { quantity: '2' },
    { categoryId: 1 },
    { productId: -1 },
    { serials: ['1', '2', '3'] },
    { productId: null },
  ]) {
    await api('tickets', { ...ticket, products: [third, { ...first, ...invalid }] }, 400)
  }
  await api('tickets/job', undefined, 404)
  await api('tickets', { ...ticket, products: [] }, 400)
  await api('tickets', { ...ticket, id: 'empty', serviceCategory: 'None', products: [] }, 201)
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
  await api('tickets', { ...ticket, products: [custom] }, 400)
  for (const products of [[], [{ product: 'Test', quantity: 1 }],
    [{ product: 'Test', quantity: 2, serials: ['SN-1'] }]]) {
    const invalid = await api('tickets', { id: 'invalid-warranty', requestType: 'Warranty', products }, 400)
    assert.match(invalid.error, /Warranty/)
  }
  await api('tickets/invalid-warranty', undefined, 404)
  const oldService = { id: 'past-service', requestType: 'Service request' }
  await api('tickets', { ...oldService, serviceCategory: 'Hardware', products: [third] }, 201)
  const originalService = await api('tickets/past-service')
  await api('tickets/past-service', { ...oldService, products: originalService.products }, 200, 'PUT')
  const retainedService = await api('tickets/past-service')
  assert.equal(retainedService.serviceCategory, 'Hardware')
  assert.deepEqual(retainedService.products, originalService.products)
  const sale = { id: 'past-sale', requestType: 'Product sales' }
  for (const product of [' ', 'x'.repeat(256), 123]) {
    await api('tickets', { ...sale, products: [{ ...custom, product }] }, 400)
  }
  await api('tickets', { ...sale, serviceCategory: 'Hardware', products: [third] }, 201)
  const previousSale = await api('tickets/past-sale')
  await api('tickets/past-sale', { ...sale, products: previousSale.products }, 200, 'PUT')
  const retainedSale = await api('tickets/past-sale')
  assert.equal(retainedSale.serviceCategory, 'Hardware')
  assert.deepEqual(retainedSale.products, previousSale.products)
  await api('tickets/past-sale', {
    ...sale, products: [{ ...custom, id: previousSale.products[0].id }],
  }, 200, 'PUT')
  const renamed = await api('tickets/past-sale')
  assert.equal(renamed.products[0].product, custom.product)
  assert.equal(renamed.products[0].productId, null)
  assert.equal(renamed.products[0].categoryId, null)
  // Exercise signature retention on rename using an older typed service ticket.
  await api('tickets', { ...ticket, requestType: 'Service request' }, 201)
  const saved = await api('tickets/job')
  assert.deepEqual(
    saved.products.map((p) => p.product),
    [item.name, item.name, products[0].name],
  )
  assert.deepEqual(saved.products[0].serials, first.serials)
  assert.equal(saved.products[1].problem, 'Screen')
  await api('tickets/job', { id: 'job', issue: 'Legacy edit' }, 200, 'PUT')
  assert.deepEqual((await api('tickets/job')).products, saved.products)
  await api('products/categories/' + category.id, { ...master, active: false }, 200, 'PUT')
  await api('tickets', { ...ticket, id: 'inactive' }, 400)
  await api('products/categories/' + category.id, { ...master, name: 'Renamed' }, 200, 'PUT')
  await api('products/types/' + type.id, { ...item, name: 'New name', active: false }, 200, 'PUT')
  assert.ok(!(await api('products')).products.some((p) => p.id === type.id))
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
    await api('tickets', { id: 'broken', products: [{ ...third, serials: ['123'] }] }, 500)
    await api('tickets/broken', undefined, 404)
    await api(
      'tickets/renamed',
      {
        ...edited,
        issue: 'Should roll back',
        products: [{ ...edited.products[0], serials: ['xyz'] }],
      },
      500,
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
  assert.equal((await admin.query('SELECT * FROM ticket_product_serials'))[0].length, 0)
  const seeded = products.find((p) => p.name === 'Monitor')
  await api(
    'products/types/' + seeded.id,
    {
      ...master,
      categoryId: seeded.categoryId,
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
    const { id } = await api('products/types', { ...item, name: 'Fixture ' + hsnCode, hsnCode }, 201)
    const entry = (await api('products?view=master')).products.find(p => p.id === id)
    assert.equal(entry.classificationCode, hsnCode)
    assert.equal(entry.classificationType, 'HSN')
  }
  const hidden = { active: false, description: 'Keep this', displayOrder: 31 }
  await api('products/categories/' + category.id, { ...hidden, name: 'Fixture' }, 200, 'PUT')
  await api('products/categories/' + category.id, { name: 'Updated fixture' }, 200, 'PUT')
  await api('products/types/' + type.id, { ...item, ...hidden }, 200, 'PUT')
  await api('products/types/' + type.id, {
    name: 'Updated device', categoryId: category.id, hsnCode: '010101',
  }, 200, 'PUT')
  const updated = await api('products?view=master')
  const device = updated.products.find(p => p.id === type.id)
  assert.equal(device.classificationCode, '010101')
  for (const entry of [updated.categories.find(c => c.id === category.id), device]) {
    assert.equal(entry.active, 0)
    assert.equal(entry.displayOrder, 31)
    assert.equal(entry.description, 'Keep this')
  }
  assert.ok((await api('products')).products.every(p => !Object.hasOwn(p, 'classificationCode')))
  console.log('PASS master CRUD, HSN validation, snapshots, serials, job rename, rollback and cascade')

  const remove = (path, status = 204) => api(path, {}, status, 'DELETE')
  const group = await api('products/categories', { ...master, name: 'History test' }, 201)
  const deviceData = { ...master, categoryId: group.id, name: 'Saved device' }
  const deviceId = (await api('products/types', deviceData, 201)).id
  const productPath = 'products/types/' + deviceId
  const groupPath = 'products/categories/' + group.id
  const line = { productId: deviceId, categoryId: group.id, quantity: 1, serials: ['TEST'] }
  await api('tickets', { id: 'retained', products: [line] }, 201)
  const original = await api('tickets/retained')
  await remove(groupPath, 409)
  await remove(productPath)
  await remove(productPath, 404)
  await api(productPath, deviceData, 404, 'PUT')
  await remove(groupPath)
  await api(groupPath, master, 404, 'PUT')
  await api('products/types', { ...deviceData, name: 'Stale' }, 400)
  await api('tickets', { id: 'stale', products: [line] }, 400)
  await migrateProducts(admin)
  for (const endpoint of ['products', 'products?view=master']) {
    const catalog = await api(endpoint)
    assert.ok(!catalog.categories.some(c => c.id === group.id))
    assert.ok(!catalog.products.some(p => p.id === deviceId))
  }
  assert.deepEqual(await api('tickets/retained'), original)
  await api('tickets/retained', { ...original, issue: 'Changed' }, 200, 'PUT')
  assert.deepEqual((await api('tickets/retained')).products, original.products)
  await remove('products/types/' + monitor.id)
  await migrateProducts(admin)
  assert.ok(!(await api('products?view=master')).products.some(p => p.id === monitor.id))
  console.log('PASS safe deletion, stale requests, setup rerun and retained ticket history')
  const restore = { ...master, name: 'History test' }
  assert.equal((await api('products/categories', restore, 201)).id, group.id)
  await api('products/categories', restore, 409)
  assert.equal((await api('products/types', deviceData, 201)).id, deviceId)
  await api('products/types', deviceData, 409)
  assert.deepEqual((await api('tickets/retained')).products, original.products)
  console.log('PASS restored catalog IDs, active duplicates and retained ticket lines')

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
        assert.deepEqual(await menu.getByRole('menuitem').allTextContents(), ['Edit', 'Delete'])
        assert.ok(await menu.evaluate(el => el.getBoundingClientRect().right <= window.innerWidth))
        await menu.getByRole('menuitem', { name: action, exact: true }).click()
      }
      const fields = () => dialog.locator('input, select, textarea').evaluateAll(
        controls => controls.map(control => control.name),
      )
      await button(masterPage, 'Add Category').click()
      assert.deepEqual(await fields(), ['categoryType', 'name'])
      const typeField = dialog.getByRole('combobox', { name: 'Type', exact: true })
      assert.equal(await typeField.inputValue(), '')
      assert.ok(await field(dialog, 'Category Name').isDisabled())
      await typeField.selectOption('Hardware')
      await field(dialog, 'Category Name').fill('Custom ' + name)
      await button(dialog, 'Save changes').click()
      await dialog.waitFor({ state: 'detached' })
      await field(masterPage, 'Search categories').fill('Custom ' + name)
      await choose('Custom ' + name, 'Edit')
      assert.deepEqual(await fields(), ['name'])
      assert.equal(await dialog.getByText(/(?:Category|Product) ID \d+|(?:Created|Updated) \d{4}/).count(), 0)
      await field(dialog, 'Category Name').fill('Custom ' + name + ' updated')
      await button(dialog, 'Save changes').click()
      await choose('Custom ' + name + ' updated', 'Edit')
      await field(dialog, 'Category Name').fill('Custom ' + name)
      await button(dialog, 'Save changes').click()
      await trigger('Custom ' + name).waitFor()
      await trigger('Custom ' + name).press('ArrowUp')
      assert.equal(await masterPage.locator('[role=menuitem]:focus').innerText(), 'Delete')
      await page.keyboard.press('Escape')
      assert.ok(await trigger('Custom ' + name).evaluate(el => el === document.activeElement))
      await button(page, 'Product Names').click()
      const codeFilter = field(masterPage, 'Filter by code availability')
      const productSearch = field(masterPage, 'Search products')
      await productSearch.fill('84713010')
      assert.equal(await masterPage.locator('.master-record').count(), 2)
      await choose('Laptop', 'Edit')
      const code = field(dialog, 'HSN Code')
      assert.equal(await code.inputValue(), '84713010')
      assert.equal(await code.isEditable(), true)
      await code.fill('1234')
      await button(dialog, 'Cancel').click()
      await productSearch.fill('997331')
      await masterPage.getByText(/997331 .*confirm type/).waitFor()
      await productSearch.fill('')
      await codeFilter.selectOption('Missing code')
      await masterPage.getByText('Wireless Keyboard', { exact: true }).waitFor()
      await codeFilter.selectOption('With code')
      await masterPage.getByText('Laptop', { exact: true }).waitFor()
      await codeFilter.selectOption('All codes')
      await button(masterPage, 'Add Product').click()
      const categoryField = dialog.getByRole('combobox', { name: 'Product Category', exact: true })
      assert.equal(await typeField.inputValue(), '')
      assert.ok(await categoryField.isDisabled())
      await typeField.selectOption('Software')
      assert.deepEqual(await categoryField.locator('option').allTextContents(), [
        'Select category', 'Software & Licenses',
      ])
      await categoryField.selectOption({ label: 'Software & Licenses' })
      await typeField.selectOption('Hardware')
      assert.equal(await categoryField.inputValue(), '')
      assert.ok(!(await categoryField.locator('option').allTextContents()).includes('Software & Licenses'))
      await button(dialog, 'Cancel').click()
      await field(masterPage, 'Filter by category').selectOption({ label: 'Custom ' + name })
      await button(masterPage, 'Add Product').click()
      assert.deepEqual(await fields(), ['categoryType', 'categoryId', 'name', 'hsnCode'])
      assert.equal(await typeField.inputValue(), 'Hardware')
      assert.equal(await categoryField.locator('option:checked').innerText(), 'Custom ' + name)
      await field(dialog, 'Product Name').fill(item)
      const hsn = field(dialog, 'HSN Code')
      await hsn.fill('12345')
      assert.equal(await hsn.evaluate(input => input.checkValidity()), false)
      await hsn.fill(mobile ? '' : '00123456')
      assert.equal(await hsn.evaluate(input => input.checkValidity()), true)
      assert.ok(await dialog.evaluate(el => el.scrollWidth <= el.clientWidth))
      await button(dialog, 'Save changes').click()
      await field(masterPage, 'Search products').fill('Widget')
      await choose(item, 'Edit')
      assert.deepEqual(await fields(), ['categoryId', 'name', 'hsnCode'])
      assert.equal(await dialog.getByText(/(?:Category|Product) ID \d+|(?:Created|Updated) \d{4}/).count(), 0)
      assert.equal(await code.inputValue(), mobile ? '' : '00123456')
      await code.fill('001234')
      await button(dialog, 'Save changes').click()
      await masterPage.getByText(/HSN 001234$/).waitFor()
      await choose(item, 'Edit')
      assert.equal(await code.inputValue(), '001234')
      await code.fill('')
      await button(dialog, 'Save changes').click()
      await masterPage.getByText(/Not configured/).waitFor()
      await choose(item, 'Edit')
      assert.equal(await code.inputValue(), '')
      await button(dialog, 'Cancel').click()

      const job = 'Ticket-' + name
      const ticketMeta = id => page.locator('.ticket-rows .row-meta').filter({
        has: page.getByText(id, { exact: true }),
      })
      const form = page.locator('dialog.new-ticket')
      await page.goto(origin + '/#new-ticket')
      await form.getByLabel('Job number').fill(job)
      await form.getByLabel('Email ID').fill('products@example.test')
      await form.getByLabel('Customer name').fill(name + ' fixture')
      await form.getByLabel('Product sales', { exact: true }).check()
      await form.getByLabel('Hardware', { exact: true }).check()
      const rows = form.locator('.product-line')
      const first = rows.nth(0)
      const second = rows.nth(1)
      const combo = (row, label) => row.getByRole('combobox', { name: label })
      const product = (row) => combo(row, 'Product Name')
      const category = (row) => combo(row, 'Product Category')
      const valid = () => form.locator('form').evaluate((el) => el.checkValidity())
      async function select(input, query, text) {
        await input.fill(query)
        const option = form.getByRole('option').filter({ hasText: text }).first()
        if (mobile) await option.tap()
        else await option.click()
      }
      await form.getByText('Loading products…').waitFor({ state: 'hidden' })
      assert.equal(await rows.count(), 1)
      assert.equal(await field(first, 'Quantity').inputValue(), '1')
      assert.equal(await valid(), false)
      await product(first).fill('tally')
      assert.equal(await first.getByRole('option').count(), 0)
      await select(product(first), 'widg', item)
      assert.equal(await category(first).inputValue(), 'Custom ' + name)
      await select(category(first), 'surv', 'CCTV & Surveillance')
      assert.equal(await product(first).inputValue(), '')
      await product(first).click()
      assert.equal(await first.locator('[role=option]').count(), 12)
      await product(first).fill('ccTv')
      assert.equal(await first.locator('[role=option]').count(), 5)
      await product(first).press('Escape')
      await category(first).fill('')
      await category(first).press('Escape')
      await product(first).fill('priNter')
      assert.equal(await first.locator('[role=option]').count(), 5)
      await product(first).fill('')
      await product(first).pressSequentially('laptop bat')
      await product(first).press('Enter')
      assert.equal(await product(first).inputValue(), 'Laptop Battery')
      await category(first).fill('')
      await select(product(first), 'lApT', 'Laptop')
      assert.equal(await category(first).inputValue(), 'Computers & Laptops')
      await field(first, 'Brand').fill('Dell')
      await field(first, 'Model Number').fill('Latitude 5450')
      await field(first, 'Product-specific Problem').fill('Screen flickers on startup')
      await field(first, 'Quantity').fill('1.5')
      assert.equal(await valid(), false)
      await field(first, 'Quantity').fill('1')
      await button(form, 'Add Product').click()
      assert.equal(await valid(), false)
      await select(category(second), 'prInt', 'Printers, Copiers & Scanners')
      await select(product(second), 'Printer', 'Laser Printer')
      await field(second, 'Quantity').fill('2')
      const serialFields = form.getByLabel('Serial Number', { exact: true })
      assert.equal(await serialFields.count(), 0)
      await field(second, 'Brand').fill('HP')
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
      assert.equal(grid, mobile ? 1 : 12)
      const brand = await field(first, 'Brand').boundingBox()
      const model = await field(first, 'Model Number').boundingBox()
      assert.ok(Math.abs(brand.width - model.width) < 1)
      assert.ok(mobile ? model.y > brand.y : brand.y === model.y && model.x > brand.x)
      assert.ok(Math.abs(model.x + model.width - (await field(first, 'Quantity').boundingBox()).x
        - (await field(first, 'Quantity').boundingBox()).width) < 2)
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
      assert.equal(await form.locator('.ticket-agreement').count(), 0)
      const creating = page.waitForRequest(request =>
        request.method() === 'POST' && request.url().endsWith('/api/tickets'),
      )
      await button(form, 'Create ticket').click()
      await form.waitFor({ state: 'detached' })
      assert.doesNotMatch((await creating).postData(), /"strokes"|"signature"|"ink"/)
      const record = await api('tickets/' + job)
      assert.doesNotMatch(JSON.stringify(record), /"strokes"|"signature"|"ink"/)
      assert.equal(record.requestType, 'Product sales')
      await ticketMeta(job).waitFor()
      assert.doesNotMatch(await ticketMeta(job).innerText(), /approved/i)
      assert.equal(record.serviceCategory, 'Hardware')
      assert.equal(record.products.length, 2)
      assert.deepEqual(record.products[1].serials, [])
      // Simulate a pre-existing sale with serials saved under the old form.
      await admin.query(
        'INSERT INTO ticket_product_serials (ticketProductId, unitNo, serialNumber) VALUES ?',
        [[[record.products[1].id, 1, 'PR-001'], [record.products[1].id, 2, 'PR-002']]],
      )
      await chooseTicketAction(page, job, 'Edit')
      assert.equal(await estimate.inputValue(), '950.50')
      assert.equal(await advance.inputValue(), '0.00')
      await advance.fill('150.75')
      assert.equal(await product(first).inputValue(), 'Laptop')
      assert.equal(await product(second).inputValue(), 'Laser Printer')
      assert.equal(await serialFields.count(), 0)
      await field(second, 'Quantity').fill('1')
      assert.equal(await valid(), false)
      await field(second, 'Quantity').fill('2')
      await button(form, 'Save changes').click()
      await form.waitFor({ state: 'detached' })
      await chooseTicketAction(page, job, 'View Tickets')
      assert.deepEqual((await api('tickets/' + job)).products[1].serials, ['PR-001', 'PR-002'])
      const history = page.locator('dialog.ticket-history')
      await history.locator('.history-info').waitFor()
      await history.getByText('Laser Printer', { exact: true }).waitFor()
      assert.equal(await history.locator('[data-field=serialNumbers]').count(), 0)
      await history.getByText('Laptop', { exact: true }).waitFor()
      assert.equal(await history.locator('[data-field="approximateServiceCharge"] dd').innerText(), '950.50')
      assert.equal(await history.locator('[data-field="advanceAmount"] dd').innerText(), '150.75')
      assert.equal(await history.locator('.ticket-agreement, [data-field=approval]').count(), 0)
      await button(history, 'Service Report').click()
      const report = page.locator('dialog.service-report')
      const service = report.getByRole('group', { name: 'Service charge' })
      const laptop = report.getByRole('group', { name: /Laptop Dell Latitude 5450 × 1/ })
      const printer = report.getByRole('group', { name: /Laser Printer HP LaserJet M1136 × 2/ })
      const charge = service.getByLabel('Charges (₹)', { exact: true })
      assert.equal(await charge.inputValue(), '950.50')
      await charge.fill('500')
      const gst = line => line.getByRole('checkbox', { name: 'GST (18%)', exact: true })
      assert.equal(await gst(report).count(), 3)
      assert.equal(await gst(service).isChecked(), false)
      await gst(service).check()
      assert.equal(await service.getByLabel('Total incl. tax (₹)').inputValue(), '590.00')
      await laptop.getByLabel('Unit price (₹)').fill('100')
      await gst(laptop).check()
      assert.equal(await laptop.getByLabel('Unit price incl. tax (₹)').inputValue(), '118.00')
      await gst(laptop).uncheck()
      assert.equal(await laptop.getByLabel('Unit price incl. tax (₹)').inputValue(), '100.00')
      assert.ok(await gst(service).isChecked())
      assert.equal(await report.getByLabel('1.18% tax').count(), 0)
      await gst(printer).check()
      await printer.getByLabel('Unit price incl. tax (₹)').fill('118.00')
      assert.equal(await printer.getByLabel('Unit price (₹)').inputValue(), '100.00')
      await printer.getByText('Product total ₹236.00', { exact: true }).waitFor()
      await report.getByText('Before tax ₹800.00', { exact: true }).waitFor()
      await report.getByText('Total amount ₹926.00', { exact: true }).waitFor()
      await report.getByText('Balance amount ₹775.25', { exact: true }).waitFor()
      assert.ok(await report.evaluate(el => el.scrollWidth <= el.clientWidth + 1))
      await button(report, 'Save Report').click()
      await report.getByText('Report saved', { exact: true }).waitFor()
      await button(report, 'Close').click()
      await button(history, 'Service Report').click()
      assert.equal(await charge.inputValue(), '500')
      assert.equal(await printer.getByLabel('Unit price incl. tax (₹)').inputValue(), '118.00')
      assert.ok(await gst(service).isChecked())
      assert.ok(await gst(printer).isChecked())
      assert.equal(await gst(laptop).isChecked(), false)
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
      assert.ok(await button(report, 'Save Report').isDisabled())
      await field(added, 'Product Name').fill('wireless key')
      const reportOption = added.getByRole('option', { name: /^Wireless Keyboard\s*Computer/ })
      if (mobile) await reportOption.tap()
      else await reportOption.click()
      assert.equal(await field(added, 'Product Name').inputValue(), 'Wireless Keyboard')
      await field(added, 'Quantity').fill('0')
      assert.ok(await button(report, 'Save Report').isDisabled())
      await field(added, 'Quantity').fill('2')
      await field(added, 'Unit price (₹)').fill('100')
      await gst(added).check()
      await added.getByText('Product total ₹236.00', { exact: true }).waitFor()
      await add.click()
      await field(additions.last(), 'Product Name').fill('Custom spare cable')
      await field(additions.last(), 'Unit price (₹)').fill('10')
      await report.getByText('Total amount ₹1,172.00', { exact: true }).waitFor()
      assert.ok(await report.evaluate(el => el.scrollWidth <= el.clientWidth + 1))
      await button(report, 'Save Report').click()
      await report.getByText('Report saved', { exact: true }).waitFor()
      await button(report, 'Close').click()
      await button(history, 'Service Report').click()
      await added.waitFor()
      assert.ok(await gst(added).isChecked())
      assert.equal(await field(added, 'Quantity').inputValue(), '2')
      assert.equal(await field(additions.last(), 'Product Name').inputValue(), 'Custom spare cable')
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
      assert.equal(await field(added, 'Product Name').inputValue(), 'Custom spare cable')
      await button(report, 'Save Report').click()
      await report.getByText('Report saved', { exact: true }).waitFor()
      assert.deepEqual(await api('tickets/' + job), originalTicket)
      console.log('PASS', name, 'report-only catalog and custom products, removal, totals and review')
      await button(report, 'Close').click()
      const savedReport = await api('tickets/' + job + '/report')
      savedReport.pricing.products[0].quantity++
      await api('tickets/' + job + '/report', savedReport, 409, 'PUT')
      console.log('PASS', name, 'itemized pricing, reverse calculation, per-line GST, persistence, review and quantity checks')
      await button(history, 'Close history').click()
      await history.waitFor({ state: 'detached' })
      await page.goto(origin + '/#master-data')
      await field(masterPage, 'Search categories').fill('Custom ' + name)
      await choose('Custom ' + name, 'Delete')
      await button(confirm, 'Delete category').click()
      await confirm.getByRole('alert').filter({ hasText: 'Move or delete' }).waitFor()
      await button(confirm, 'Cancel').click()
      await button(page, 'Product Names').click()
      await field(masterPage, 'Search products').fill(item)
      await choose(item, 'Delete')
      await button(confirm, 'Cancel').click()
      await choose(item, 'Delete')
      await button(confirm, 'Delete product').click()
      await masterPage.getByText('No matches').waitFor()
      await button(page, 'Product Categories').click()
      await field(masterPage, 'Search categories').fill('Custom ' + name)
      await choose('Custom ' + name, 'Delete')
      await button(confirm, 'Delete category').click()
      await masterPage.getByText('No matches').waitFor()
      await page.goto(origin + '/#new-ticket')
      const option = label => form.getByLabel(label, { exact: true })
      const chooseType = async label => {
        await option(label).check()
        await form.getByText('Loading products…').waitFor({ state: 'hidden' })
      }
      const manualName = row => row.getByRole('textbox', { name: 'Product Name', exact: true })
      for (const type of ['Project', 'AMC', 'Warranty']) {
        const warranty = type === 'Warranty'
        const id = type + '-' + name
        await option('Job number').fill(id)
        await option(type).check()
        assert.equal(await form.locator('[name=serviceCategory]').count(), 0)
        assert.equal(await form.locator('.product-details [role=combobox]').count(), 0)
        await manualName(first).fill(type + ' custom item')
        await field(first, 'Quantity').fill('2')
        assert.equal(await serialFields.count(), warranty ? 1 : 0)
        if (warranty) {
          assert.equal(await valid(), false)
          await serialFields.fill('SN-1')
          assert.equal(await valid(), false)
          await serialFields.fill('SN-1\nSN-2')
          assert.ok(await valid())
          await button(form, 'Add Product').click()
          await manualName(second).fill('Warranty accessory')
          assert.equal(await valid(), false)
          await field(second, 'Serial Number').fill('SN-3')
          assert.ok(await valid())
          assert.ok(await form.locator('.ticket-fields').evaluate(el => el.scrollWidth <= el.clientWidth + 1))
        }
        assert.equal(await form.locator('.ticket-agreement').count(), 0)
        await button(form, 'Create ticket').click()
        await form.waitFor({ state: 'detached' })
        const manual = await api('tickets/' + id)
        assert.equal(manual.requestType, type)
        await ticketMeta(id).waitFor()
        assert.doesNotMatch(await ticketMeta(id).innerText(), /approved/i)
        assert.equal(manual.serviceCategory, null)
        assert.deepEqual(manual.products[0].serials, warranty ? ['SN-1', 'SN-2'] : [])
        assert.equal(manual.products[0].product, type + ' custom item')
        await chooseTicketAction(page, id, 'View Tickets')
        await history.getByText(type + ' custom item', { exact: true }).waitFor()
        assert.equal(await history.locator('.ticket-agreement, [data-field=approval]').count(), 0)
        await button(history, 'Close history').click()
        await history.waitFor({ state: 'detached' })
        await chooseTicketAction(page, id, 'Edit')
        assert.equal(await manualName(first).inputValue(), type + ' custom item')
        if (warranty) {
          assert.equal(await field(first, 'Serial Number').inputValue(), 'SN-1\nSN-2')
          assert.equal(await field(second, 'Serial Number').inputValue(), 'SN-3')
          await field(first, 'Quantity').fill('1')
          assert.equal(await valid(), false)
          await field(first, 'Serial Number').fill('SN-4')
          await button(form, 'Save changes').click()
          await form.waitFor({ state: 'detached' })
          const matches = await api('tickets/search', { requestType: 'Warranty', paged: true })
          assert.ok(matches.rows.some(row => row.id === id))
          await chooseTicketAction(page, id, 'View Tickets')
          await history.getByText('SN-4', { exact: true }).waitFor()
          await history.getByText('SN-3', { exact: true }).waitFor()
          await button(history, 'Close history').click()
          await history.waitFor({ state: 'detached' })
          console.log('PASS', name, 'Warranty serial counts, multiple products, edit, search and display')
        } else {
          assert.equal(await serialFields.count(), 0)
          await button(form, 'Cancel').click()
        }
        await form.waitFor({ state: 'detached' })
        await page.goto(origin + '/#new-ticket')
      }
      const serviceJob = 'Service-' + name
      await option('Job number').fill(serviceJob)
      await option('Customer name').fill(name + ' service')
      await option('Service request').check()
      assert.equal(await form.locator('[name=serviceCategory]').count(), 0)
      assert.equal(await form.locator('.product-details [role=combobox]').count(), 0)
      assert.ok(await manualName(first).isVisible())
      assert.ok(await valid())
      await manualName(first).fill('Custom build')
      await field(first, 'Brand').fill('Fixture')
      await field(first, 'Model Number').fill('A7')
      await field(first, 'Quantity').fill('2')
      assert.equal(await serialFields.count(), 0)
      await option('Warranty').check()
      await field(first, 'Serial Number').fill('WARRANTY-ONLY')
      await option('Service request').check()
      await button(form, 'Add Product').click()
      assert.equal(await valid(), false)
      await manualName(second).fill('Custom accessory')
      assert.equal(await serialFields.count(), 0)
      assert.ok(await form.locator('.ticket-fields').evaluate(el => el.scrollWidth <= el.clientWidth + 1))
      await option('Product sales').check()
      assert.equal(await form.locator('.product-details').isVisible(), false)
      await chooseType('None')
      assert.ok(await valid())
      await category(first).click()
      await first.getByRole('option', { name: 'Software & Licenses' }).waitFor()
      await first.getByRole('option', { name: 'Computers & Laptops' }).waitFor()
      await category(first).press('Escape')
      await chooseType('Software')
      await category(first).click()
      assert.deepEqual(await first.getByRole('option').allTextContents(), ['Software & Licenses'])
      await category(first).press('Escape')
      await select(product(first), 'tall', 'Tally Software')
      assert.equal(await category(first).inputValue(), 'Software & Licenses')
      await button(form, 'Add Product').click()
      await product(second).fill('router')
      assert.equal(await second.getByRole('option').count(), 0)
      await select(product(second), 'anti', 'Antivirus Software')
      await chooseType('Hardware')
      assert.equal(await rows.count(), 1)
      assert.equal(await product(first).inputValue(), '')
      await select(product(first), 'router', 'Router')
      await chooseType('Software')
      assert.equal(await product(second).inputValue(), 'Antivirus Software')
      await option('Service request').check()
      assert.equal(await manualName(first).inputValue(), 'Custom build')
      assert.equal(await manualName(second).inputValue(), 'Custom accessory')
      assert.ok(await valid())
      await estimate.fill('950.50')
      await advance.fill('0')
      await approveOnDevice(page, form)
      await option('Project').check()
      assert.equal(await form.locator('.ticket-agreement').count(), 0)
      assert.ok(await button(form, 'Create ticket').isEnabled())
      await option('Service request').check()
      await approveForm(page, form)
      await button(form, 'Create ticket').click()
      await form.waitFor({ state: 'detached' })
      const serviceTicket = await api('tickets/' + serviceJob)
      assert.equal(serviceTicket.requestType, 'Service request')
      for (const view of ['Grid view', 'List view']) {
        await page.locator('.results').getByLabel(view).click()
        await ticketMeta(serviceJob).getByText('Approved', { exact: true }).waitFor()
        assert.ok(await ticketMeta(serviceJob).evaluate(el => el.scrollWidth <= el.clientWidth + 1))
      }
      console.log('PASS', name, 'approval only on service request history in both views')
      assert.equal(serviceTicket.serviceCategory, null)
      assert.equal(serviceTicket.product, 'Custom build')
      assert.deepEqual(serviceTicket.products.map(p => p.product), ['Custom build', 'Custom accessory'])
      assert.deepEqual(serviceTicket.products.map(p => p.serials), [[], []])
      assert.ok(serviceTicket.products.every(p => p.productId === null && p.categoryId === null))
      await chooseTicketAction(page, serviceJob, 'Edit')
      assert.equal(await form.locator('[name=serviceCategory]').count(), 0)
      assert.equal(await manualName(first).inputValue(), 'Custom build')
      assert.equal(await field(first, 'Model Number').inputValue(), 'A7')
      assert.equal(await serialFields.count(), 0)
      await manualName(first).fill('Revised build')
      await advance.fill('150.75')
      await button(form, 'Save changes').click()
      await form.waitFor({ state: 'detached' })
      const revised = await api('tickets/' + serviceJob)
      assert.equal(revised.product, 'Revised build')
      assert.deepEqual(revised.products.map(p => p.serials), [[], []])
      assert.equal(revised.products[1].product, 'Custom accessory')
      assert.ok(!(await api('products')).products.some(p => p.name === 'Revised build'))
      console.log('PASS', name, 'manual service entry, independent drafts, multi-product save and edit')
      await chooseTicketAction(page, serviceJob, 'View Tickets')
      await history.getByText('Revised build', { exact: true }).waitFor()
      const originalAgreement = history.getByText('Original ticket agreement', { exact: true })
      await originalAgreement.click()
      const agreed = history.locator('details .saved-feedback')
      await agreed.getByText('0.00', { exact: true }).or(agreed.getByText('0', { exact: true })).waitFor()
      await agreed.getByText('Service Terms and Conditions').waitFor()
      await originalAgreement.click()
      console.log('PASS', name, 'ticket amounts on device, creation, edit and original agreement')
      await button(history, 'Close history').click()
      await history.waitFor({ state: 'detached' })
      // Already signed tickets remain readable after reclassification.
      await chooseTicketAction(page, serviceJob, 'Edit')
      await option('Project').check()
      await button(form, 'Save changes').click()
      await form.waitFor({ state: 'detached' })
      await chooseTicketAction(page, serviceJob, 'View Tickets')
      await history.getByText('Project', { exact: true }).waitFor()
      assert.equal(await history.locator('.ticket-agreement').count(), 0)
      const preview = history.locator('.signature-preview')
      await preview.getByText('Customer e-signature').waitFor()
      assert.ok(await preview.locator('polyline').count() > 0)
      assert.equal(await preview.locator('button, input, canvas, a').count(), 0)
      await button(history, 'Close history').click()
      await history.waitFor({ state: 'detached' })
      await chooseTicketAction(page, serviceJob, 'View Tickets')
      await preview.waitFor()
      const points = await preview.locator('polyline').first().getAttribute('points')
      const otherTab = await browser.newPage()
      try {
        await otherTab.goto(origin + '/#tickets')
        await chooseTicketAction(otherTab, serviceJob, 'View Tickets')
        const otherHistory = otherTab.locator('dialog.ticket-history')
        await otherHistory.getByText('Revised build', { exact: true }).waitFor()
        assert.equal(await otherHistory.locator('[data-field=serialNumbers]').count(), 0)
        assert.equal(await otherHistory.locator('.signature-preview polyline').first().getAttribute('points'), points)
      } finally {
        await otherTab.close()
      }
      assert.ok(await preview.isVisible())
      await page.reload()
      await chooseTicketAction(page, serviceJob, 'View Tickets')
      await history.getByText('Revised build', { exact: true }).waitFor()
      assert.equal(await history.locator('[data-field=serialNumbers]').count(), 0)
      assert.equal(await preview.locator('polyline').first().getAttribute('points'), points)
      console.log('PASS', name, 'read-only ticket signature persists across isolated browsers and reload')
      await button(history, 'Close history').click()
      await history.waitFor({ state: 'detached' })
      // Simulate another technician replacing the job while this tab remains open.
      await remove('tickets/' + serviceJob)
      await api('tickets', { id: serviceJob, name: serviceTicket.name, issue: 'Replacement ticket' }, 201)
      await chooseTicketAction(page, serviceJob, 'View Tickets')
      await history.getByText('Replacement ticket').waitFor()
      assert.equal(await preview.locator('polyline').getAttribute('points'), '10,40 70,90')
      await button(history, 'Close history').click()
      await history.waitFor({ state: 'detached' })
      console.log('PASS', name, 'reused job only shows its own signature')
      await page.goto(origin + '/#new-ticket')
      await option('Product sales').check()
      await chooseType('Software')
      await product(first).fill('router')
      assert.equal(await first.getByRole('option').count(), 0)
      await chooseType('None')
      assert.ok(await valid())
      await select(product(first), 'tally', 'Tally Software')
      await button(form, 'Add Product').click()
      await select(product(second), 'router', 'Router')
      assert.ok(await valid())
      assert.deepEqual(errors, [])
      console.log(
        'PASS',
        name,
        'master, search, category, mixed ticket, serials, edit, history and layout',
      )
    } finally {
      await browser.close()
    }
  }
})
