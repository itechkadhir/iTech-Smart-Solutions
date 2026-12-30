import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { chromium } from 'playwright-core'
import { migrate } from '../../backend/tc/migration.mjs'
import { grantTeamTables, stage } from './stage.mjs'

await stage(async ({ admin, host, hostPool, featurePool, serve }) => {
  assert.equal((await admin.query('SELECT DATABASE() db'))[0][0].db, 'synthetic')
  await migrate(admin, { enabled: true })
  await grantTeamTables(admin)
  const auth = {
    active: true, permissions: ['tc:read', 'tc:write'], zone: 'Asia/Kolkata',
    workspace: randomUUID(), member: randomUUID(), binding: randomUUID(), csrf: randomUUID(),
  }
  const { origin } = await serve(base => host.after(hostPool, {
    origin: base, pool: featurePool, enabled: () => true, resolveAccess: () => auth,
  }))
  const browser = await chromium.launch({ channel: 'chrome' })
  try {
    const page = await browser.newPage({ serviceWorkers: 'block', viewport: { width: 1440, height: 960 } })
    page.setDefaultTimeout(10000)
    const errors = []
    page.on('pageerror', error => errors.push(error.message))
    await page.context().route('**/*', route =>
      new URL(route.request().url()).origin === origin ? route.continue() : route.abort())
    const tc = page.locator('[data-tc]')
    const key = value => page.keyboard.press(value)
    const dialog = tc.locator('dialog[open]')
    const focus = async locator => {
      await locator.waitFor()
      assert.ok(await locator.evaluate(el => el.matches(':focus')), 'Expected focus on ' + locator)
    }
    const named = name => tc.getByRole('dialog', { name, exact: true }).waitFor()
    const submit = dialog.locator('[type=submit]')
    const cancel = dialog.getByRole('button', { name: 'Cancel' })
    const title = dialog.getByLabel('Title', { exact: true })
    const create = tc.getByRole('button', { name: 'New Task', exact: true })
    const addList = tc.locator('.add-list')
    const tab = name => tc.getByRole('tab', { name, exact: true })
    const actions = tc.getByLabel('List actions')
    const row = tc.locator('[data-task]')
    const menu = row.locator('select')
    async function close(opener, press = 'Escape') {
      await key(press)
      await dialog.waitFor({ state: 'detached' })
      await focus(opener)
    }
    async function choose(control, value, name) {
      await control.focus()
      await control.selectOption(value)
      await named(name)
    }
    async function newList(name) {
      await addList.press('Enter')
      await named('New list')
      const input = dialog.getByLabel('List name')
      await focus(input)
      await key('Shift+Tab')
      await focus(cancel)
      await key('Tab')
      await focus(input)
      await input.fill(name)
      await close(addList, 'Enter')
    }
    async function move(grip, arrow) {
      await grip.focus()
      await Promise.all([
        page.waitForResponse(r => r.url().endsWith('/api/tc/state') && r.request().method() === 'POST'),
        key(arrow),
      ])
      await tc.locator('.board-content [role=status]').filter({ hasText: /^Saved\.$/ }).waitFor()
      await focus(grip)
    }

    await page.goto(origin + '/#tasks')
    await newList('First')
    await newList('Second')
    await tab('Second').focus()
    for (const [arrow, name] of [
      ['ArrowLeft', 'First'], ['Home', 'Starred'], ['ArrowLeft', 'Second'],
      ['ArrowRight', 'Starred'], ['End', 'Second'],
    ]) {
      await key(arrow)
      await focus(tab(name))
      assert.equal(await tc.locator('[role=tab][tabindex="0"]').count(), 1)
      await tc.getByRole('tabpanel', { name }).waitFor()
    }
    await key('Tab')
    await focus(tc.getByRole('button', { name: /^Reorder Second/ }))
    await move(tc.getByRole('button', { name: /^Reorder Second/ }), 'ArrowLeft')
    await choose(actions, 'rename', 'Rename list')
    await close(actions)
    await choose(actions, 'remove', 'Remove empty list?')
    await focus(cancel)
    await close(actions, 'Enter')
    await create.press('Enter')
    await named('New Task')
    await focus(title)
    await title.fill('Workshop visit')
    await submit.focus()
    await key('Tab')
    await focus(dialog.getByLabel('Close'))
    await key('Shift+Tab')
    await focus(submit)
    await close(create, 'Enter')
    await row.waitFor()
    for (const [option, name] of [['view', 'View Task'], ['sub', 'New subtask'], ['move', 'Move task'], ['remove', 'Remove task?']]) {
      await choose(menu, option, name)
      if (option === 'remove') await focus(cancel)
      if (option === 'sub') await focus(title)
      if (option === 'view') {
        await focus(dialog.getByLabel('Close'))
        await key('Shift+Tab')
        await focus(dialog.locator('summary'))
      }
      await close(menu)
    }
    await choose(menu, 'edit', 'Edit Task')
    await title.fill('Workshop visit updated')
    // Fail one write before it reaches the disposable database.
    await page.route(origin + '/api/tc/state', route => route.fulfill({
      status: 400, json: { error: 'Not saved.' },
    }), { times: 1 })
    await key('Enter')
    await dialog.getByRole('alert').filter({ hasText: /\S/ }).waitFor()
    await focus(title)
    assert.equal(await title.inputValue(), 'Workshop visit updated')
    await close(menu, 'Enter')
    const search = tc.getByRole('searchbox')
    await search.fill('Workshop')
    const result = tc.locator('.results button')
    await result.waitFor()
    await key('ArrowDown')
    await focus(result)
    await key('Escape')
    await focus(search)
    assert.equal(await search.inputValue(), '')
    await search.fill('Workshop')
    await result.waitFor()
    await key('ArrowUp')
    await key('Enter')
    await tc.locator('.highlight').waitFor()
    await focus(row.locator('.grip'))
    await row.getByRole('checkbox').press('Space')
    await focus(tc.locator('summary'))

    await page.goto(origin + '/#calendar')
    const month = tc.locator('.month')
    await month.press('Enter')
    await search.focus()
    await key('Escape')
    await focus(month)
    await create.press('Enter')
    await named('New Task')
    await title.fill('Delivery')
    await close(create, 'Enter')
    const edit = tc.getByRole('button', { name: 'Edit schedule for Delivery', exact: true })
    await edit.press('Enter')
    await named('Edit Task')
    await title.fill('Delivery updated')
    const changed = tc.getByRole('button', { name: 'Edit schedule for Delivery updated', exact: true })
    await close(changed, 'Enter')
    await move(tc.getByRole('button', { name: /^Reschedule Delivery updated/ }), 'ArrowRight')

    auth.permissions = ['tc:read']
    await page.reload()
    const readOnly = tc.getByRole('button', { name: 'View schedule for Delivery updated' })
    await readOnly.press('Enter')
    await named('View task')
    await focus(cancel)
    await key('Tab')
    await focus(cancel)
    assert.equal(await submit.count(), 0)
    await close(readOnly)
    await page.goto(origin + '/#tasks')
    await search.fill('Workshop')
    await result.waitFor()
    await key('ArrowDown')
    await key('Enter')
    await focus(tc.locator('.highlight button:enabled'))

    await page.setViewportSize({ width: 750, height: 900 })
    await page.goto(origin + '/#dashboard')
    const picker = page.locator('.mobile-period')
    await picker.locator('summary').press('ArrowDown')
    await focus(picker.locator('button').first())
    await key('End')
    await focus(picker.locator('button').last())
    await key('Escape')
    await focus(picker.locator('summary'))
    assert.deepEqual(errors, [])
    console.log('PASS task dialogs, list navigation, focus restoration, search, Calendar, Dashboard period')
  } finally {
    await browser.close()
  }
})
