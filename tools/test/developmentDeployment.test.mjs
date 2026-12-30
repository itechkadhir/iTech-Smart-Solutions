import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'

function deployment(name) {
  const url = new URL('../../frontend/wrangler.' + name + '.jsonc', import.meta.url)
  const config = JSON.parse(readFileSync(url, 'utf8').trim())
  return { config, entry: new URL(config.main, url), origin: 'https://' + config.name + '.nitheenkumar042.workers.dev' }
}

const staff = deployment('dev')
const customer = deployment('signing')

test('development Workers keep distinct private services and only staff serves the app build', () => {
  const common = ['name', 'main', 'workers_dev', 'preview_urls', 'compatibility_date', 'vpc_services']
  for (const [site, name, main, binding, extra] of [
    [staff, 'itech-smart-solutions-dev', './worker.network.js', 'BACKEND', ['assets']],
    [customer, 'itech-sign-dev', './worker.signing.js', 'SIGNING', ['account_id', 'observability']],
  ]) {
    const { config } = site
    assert.deepEqual(Object.keys(config).sort(), [...common, ...extra].sort())
    assert.equal(config.name, name)
    assert.equal(config.main, main)
    assert.equal(config.workers_dev, true)
    assert.equal(config.preview_urls, false)
    const id = config.vpc_services[0].service_id
    assert.match(id, /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i)
    assert.deepEqual(config.vpc_services, [{ binding, service_id: id, remote: true }])
  }
  assert.notEqual(staff.config.vpc_services[0].service_id, customer.config.vpc_services[0].service_id)
  assert.match(customer.config.account_id, /^[0-9a-f]{32}$/i)
  assert.deepEqual(customer.config.observability, { enabled: false })
  assert.deepEqual(staff.config.assets, {
    directory: './dist', binding: 'ASSETS', not_found_handling: 'single-page-application', run_worker_first: true,
  })
})

test('configured entry points accept only their own development hostname and fail closed offline', async () => {
  for (const [site, other, path, denied] of [[staff, customer, '/', 403], [customer, staff, '/sign/', 404]]) {
    const { default: worker } = await import(site.entry.href)
    const request = origin => Object.assign(new Request(origin + path, {
      headers: { 'CF-Connecting-IP': '192.0.2.10' },
    }), { cf: {} })
    const env = { ASSETS: { fetch: () => new Response('unexpected staff app') } }
    assert.equal((await worker.fetch(request(other.origin), env)).status, denied)
    assert.equal((await worker.fetch(request(site.origin), env)).status, 503)
  }
})
