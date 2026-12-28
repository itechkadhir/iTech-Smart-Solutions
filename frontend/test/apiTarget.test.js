import assert from 'node:assert/strict'
import test from 'node:test'
import { apiProxy, localApi, resolveApiTarget } from '../apiTarget.mjs'

test('the default and localhost alias select the workspace API', () => {
  assert.equal(resolveApiTarget(), localApi)
  assert.equal(resolveApiTarget('http://127.0.0.1:3101/'), localApi)
  assert.equal(resolveApiTarget('http://localhost:3101'), localApi)
})

test('an HTTPS origin proxies the entire staff API without rewriting its paths', () => {
  const origin = 'https://api.example.com:8443'
  assert.deepEqual(apiProxy(resolveApiTarget(origin + '/')), {
    '/api': { target: origin, changeOrigin: true },
  })
})

test('invalid targets stop startup instead of selecting another API', () => {
  for (const input of [
    '', '/api', 'http://api.example.com', 'http://127.0.0.1:3001',
    'https://api.example.com/api', 'https://api.example.com?key=1',
    'https://api.example.com/#link', 'https://user:pass@api.example.com',
  ]) assert.throws(() => resolveApiTarget(input), /API_TARGET/)
})
