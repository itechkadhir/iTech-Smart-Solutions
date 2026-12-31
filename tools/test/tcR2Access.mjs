import assert from 'node:assert/strict'
import { chromium } from 'playwright-core'
import { stageR2, client, request, prepareR2Storage } from './tcR2Stage.mjs'

const list = (id) => ({ type: 'new-list', id, name: id })
const write = (expectedRevision, action) => ({ expectedRevision, action })

async function checkNavigation(allowed, denied, cookie) {
  const browser = await chromium.launch({
    channel: 'chrome', headless: true,
    args: ['--disable-background-networking', '--disable-sync', '--no-proxy-server',
      '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1'],
  })
  try {
    for (const [origin, visible] of [[denied, false], [allowed, true]]) {
      const context = await browser.newContext({ serviceWorkers: 'block' })
      await context.route('**/*', route =>
        new URL(route.request().url()).origin === origin ? route.continue() : route.abort())
      await context.addCookies([{ url: origin, name: 'test_session', value: cookie.split('=')[1], httpOnly: true }])
      const page = await context.newPage()
      page.setDefaultTimeout(10000)
      const policy = page.waitForResponse(r => r.url().endsWith('/api/tc/availability'))
      await page.goto(origin + '/#tasks')
      assert.equal((await policy).status(), visible ? 200 : 404)
      await page.locator(visible ? '[data-tc]' : '#sidebar a[href="#tickets"]').waitFor()
      for (const route of ['tasks', 'calendar'])
        assert.equal(await page.locator('#sidebar a[href="#' + route + '"]').count(), visible ? 1 : 0)
      if (visible) {
        await page.locator('#sidebar a[href="#calendar"]').click()
        await page.locator('[data-tc] .schedule-grid').waitFor()
      } else {
        assert.equal(await page.locator('[data-tc]').count(), 0)
      }
      await context.close()
    }
  } finally {
    await browser.close()
  }
}

await stageR2(async ({ admin, signIn, start, resolveSession, hostPool, featurePool }) => {
  await prepareR2Storage(admin, hostPool, featurePool)
  const [tables] = await admin.query('SHOW TABLES')
  const legacy = await start({ r2: undefined })
  const team = await client(legacy)
  assert.equal(team.policy.r2, undefined)
  const baseline = await team.save(0, list('legacy'))
  const missing = await start({ resolveSession: undefined })
  const disabled = await start({ tcEnabled: 'false' })
  const a = signIn(0, 0)
  for (const origin of [missing, disabled]) {
    const health = await fetch(origin + '/api/health')
    assert.equal(health.status, 200)
    for (const path of ['availability', 'state', 'tasks/private', 'today', 'search?q=private'])
      await request(origin, path, { cookie: a.cookie, policy: team.policy, status: 404 })
    await request(origin, 'state', { cookie: a.cookie, policy: team.policy, body: write(0, list('no')), status: 404 })
  }
  console.log('PASS legacy mode, missing provider and master disable, unrelated health intact')

  let revoke = false
  const origin = await start({
    resolveSession(req) {
      const current = resolveSession(req)
      if (revoke && req.method === 'POST') {
        revoke = false
        current.active = false
        return { ...current, active: true }
      }
      return current
    },
  })
  await request(origin, 'availability', { cookie: team.cookie, status: 403 })
  await request(origin, 'state', { cookie: team.cookie, policy: team.policy, status: 403 })
  const owner = await client(origin, a.cookie)
  assert.equal(owner.policy.r2, true)
  assert.equal(owner.policy.canWrite, true)
  await owner.save(0, list('private'))
  const task = { type: 'add-task', id: 'item', listId: 'private', title: 'Synthetic',
    notes: '', priority: 'normal', scope: 'work', repeat: 'none', due: null, schedule: null }
  await owner.save(1, task)
  const star = { type: 'set-star', id: 'item', star: true }
  const saved = await owner.save(2, star)
  assert.deepEqual(saved.stars, ['item'])
  await owner.save(2, star, 409)

  for (const other of [signIn(1, 0), signIn(0, 1), signIn(1, 1)]) {
    const isolated = await client(origin, other.cookie)
    assert.deepEqual(await isolated.read(), { revision: 0, lists: [], tasks: [], stars: [], holds: [] })
    assert.deepEqual(await isolated.send('search?q=Synthetic'), [])
    await isolated.send('tasks/item', { status: 404 })
    await isolated.save(0, task, 404)
    await isolated.save(0, star, 404)
    await isolated.send('state', { policy: owner.policy, status: 403 })
  }
  const renewal = await client(origin, signIn(0, 0).cookie)
  assert.deepEqual(await renewal.read(), saved)
  const reader = await client(origin, signIn(0, 0, ['tc:read']).cookie)
  assert.equal(reader.policy.canWrite, false)
  assert.deepEqual(await reader.read(), saved)
  await reader.save(3, list('no'), 403)
  await owner.save(3, star, 403, { 'X-CSRF-Token': 'wrong' })
  await owner.save(3, star, 403, { Origin: 'http://127.0.0.1:1' })
  await owner.save(3, { ...star, actor: a.session.member }, 400)
  await owner.send('state?workspace=anything', { status: 400 })
  await owner.send('state', { body: { ...write(3, star), member: a.session.member }, status: 400 })
  console.log('PASS two members x two workspaces, stable stars, read-only, CSRF, binding, identity and revision checks')

  const oldWorkspace = a.session.workspace
  a.session.workspace = signIn(0, 1).session.workspace
  await owner.send('tasks/item', { status: 403 })
  a.session.workspace = oldWorkspace
  revoke = true
  await owner.save(3, list('revoked'), 403)
  await owner.send('state', { status: 403 })
  assert.deepEqual(await renewal.read(), saved)
  await checkNavigation(origin, missing, renewal.cookie)
  console.log('PASS stale tab, mid-write rollback and Chrome Tasks/Calendar navigation gate')

  const off = await start({ r2: 'false' })
  const back = await client(off)
  assert.equal(back.policy.r2, undefined)
  assert.deepEqual(await back.read(), baseline)
  await request(off, 'state', { cookie: renewal.cookie, policy: renewal.policy, status: 403 })
  assert.deepEqual(await (await client(await start(), renewal.cookie)).read(), saved)
  assert.deepEqual((await admin.query('SHOW TABLES'))[0], tables)
  console.log('PASS off/on/off, legacy board unchanged, R2 test records retained, no new tables')
})
