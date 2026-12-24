import assert from 'node:assert/strict'
import { chromium } from 'playwright-core'
import { stage } from './stage.mjs'

await stage(async ({ admin, host, hostPool, serve }) => {
  const [[schema]] = await admin.query('SELECT DATABASE() AS name')
  assert.equal(schema.name, 'synthetic')
  const { origin } = await serve(() => host.before(hostPool))
  const post = (path, body, version) => fetch(origin + '/api/customers/' + path, {
    method: version ? 'PUT' : 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...(version && { 'X-Record-Version': version }),
    },
    body: JSON.stringify(body),
  })
  const profile = (name, mobile = '5550100000') => ({
    name, mobile, contact: '', email: '', address: '', gst: '', type: 'Company',
  })
  const add = async (...customers) => (await post('import', { customers })).json()
  const find = async name => {
    const data = await (await post('search', { term: name, history: true, paged: true })).json()
    return data.rows.find(row => row.name === name)
  }
  const edit = (row, details) => post(row.serial, details, row.editVersion)
  const count = async name =>
    (await admin.execute('SELECT COUNT(*) AS n FROM customers WHERE name = ?', [name]))[0][0].n

  const bad = profile('Invalid mobile', 'alphabet')
  const rejected = await post('import', { customers: [profile('First valid'), bad] })
  assert.equal(rejected.status, 400)
  assert.match((await rejected.json()).error, /row 2.*contact number/)
  assert.equal(await count('First valid'), 0)
  const formatted = profile('Formatted', '+91 (555) 123-45 ext. 123')
  assert.equal((await add(formatted)).imported, 1)
  const record = await find(formatted.name)
  assert.equal(record.mobile, formatted.mobile)
  assert.equal((await edit(record, bad)).status, 400)
  await admin.execute('UPDATE customers SET mobile = ? WHERE serial = ?', [bad.mobile, record.serial])
  const legacy = await find(formatted.name)
  assert.equal((await edit(legacy, { ...formatted, mobile: legacy.mobile, contact: 'Updated' })).status, 200)
  assert.equal((await find(formatted.name)).mobile, bad.mobile)
  console.log('PASS invalid import atomicity, formatted mobile, changed and legacy values')

  const original = profile('Delta One')
  const changed = profile('Delta Two')
  const other = profile('Delta Three')
  assert.equal((await add(original, other)).imported, 2)
  assert.equal((await edit(await find(original.name), changed)).status, 200)
  assert.deepEqual(await add(original), { imported: 0, skipped: 1 })
  const second = await find(other.name)
  assert.equal((await edit(second, profile('  Delta Two  '))).status, 409)
  assert.equal(await count(changed.name), 1)
  assert.deepEqual(await find(other.name), second)
  assert.equal((await edit(second, other)).status, 200)
  assert.equal((await edit(await find(changed.name), original)).status, 200)
  console.log('PASS exact duplicates rejected, shared phones, self-edits and historical IDs preserved')

  const target = profile('Race target')
  const first = await find(original.name)
  const edits = await Promise.all([edit(first, target), edit(second, target)])
  assert.deepEqual(edits.map(response => response.status).sort(), [200, 409])
  assert.equal(await count(target.name), 1)
  const next = profile('Import target')
  const [update, added] = await Promise.all([edit(await find(target.name), next), add(next)])
  assert.deepEqual([update.status, added.imported], added.imported ? [409, 1] : [200, 0])
  assert.equal(await count(next.name), 1)
  const [[lock]] = await admin.query("SELECT IS_FREE_LOCK(CONCAT('itech.customers:', DATABASE())) AS available")
  assert.equal(lock.available, 1)
  console.log('PASS concurrent edits and import vs edit leave one matching profile and release the lock')

  const company = { ...profile('Former Company', ''), gst: 'GST-EXAMPLE' }
  assert.equal((await add(company)).imported, 1)
  const browser = await chromium.launch({
    executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe',
  })
  try {
    const page = await browser.newPage()
    page.setDefaultTimeout(8000)
    await page.goto(origin + '/#customer-register')
    await page.getByRole('button', { name: 'Add Customer', exact: true }).click()
    const create = page.locator('dialog.add-customer-dialog')
    await create.getByLabel('Contact number').fill('letters')
    await create.locator('button[type=submit]').click()
    await create.getByRole('alert').filter({ hasText: /contact number/ }).waitFor()
    await create.getByRole('button', { name: 'Cancel' }).click()
    const row = page.locator('.customer-row').filter({ hasText: company.name })
    const dialog = page.locator('dialog.edit-customer-dialog')
    const gst = dialog.getByLabel('GST number')
    async function selectType(type) {
      await row.getByLabel('Actions for ' + company.name).click()
      await page.getByRole('menuitem', { name: 'Edit' }).click()
      await dialog.getByLabel('Customer type').selectOption(type)
      if (type === 'Individual') assert.ok(await gst.isHidden())
      else assert.equal(await gst.inputValue(), company.gst)
      await dialog.getByRole('button', { name: 'Save changes' }).click()
      await dialog.waitFor({ state: 'detached' })
      await page.reload()
      await row.waitFor()
    }
    assert.ok((await row.innerText()).includes(company.gst))
    await selectType('Individual')
    assert.equal((await find(company.name)).gst, company.gst)
    for (const view of ['List', 'Grid']) {
      await page.locator('.customer-directory').getByLabel(view + ' view', { exact: true }).click()
      assert.ok(!(await row.innerText()).includes(company.gst))
      await row.locator('.customer-summary').click()
      const details = page.locator('dialog.customer-view')
      await details.waitFor()
      assert.ok(!(await details.innerText()).includes(company.gst))
      await page.keyboard.press('Escape')
      await details.waitFor({ state: 'detached' })
    }
    await selectType('Company')
    assert.ok((await row.innerText()).includes(company.gst))
    console.log('PASS individual GST hidden in list, grid and details, restored on conversion to company')
  } finally {
    await browser.close()
  }
})
