import assert from 'node:assert/strict'
import test from 'node:test'
import { queuedReads } from '../queuedReads.js'
import { ticketSearchBatch } from '../search.js'

test('Identical pending reads share work, different options and pools stay independent', async () => {
  const read = queuedReads()
  let runs = 0
  const load = () => ++runs
  const batch = await Promise.all(Array.from({ length: 100 }, () => read(['UTC', true], load)))
  assert.deepEqual([...new Set(batch)], [1])
  assert.equal(runs, 1)
  await Promise.all([read(['UTC', false], load), read(['UTC', true], load), queuedReads()(['UTC', true], load)])
  assert.equal(runs, 4)
})

test('A change during an active read is visible to every later caller', async () => {
  const read = queuedReads()
  const started = Promise.withResolvers()
  const finish = Promise.withResolvers()
  const first = read('same', () => {
    started.resolve()
    return finish.promise
  })
  await started.promise
  const second = read('same', () => 'new')
  const third = read('same', () => assert.fail('duplicate read'))
  finish.resolve('old')
  assert.deepEqual(await Promise.all([first, second, third]), ['old', 'new', 'new'])
  await assert.rejects(read('same', () => { throw Error('unavailable') }), /unavailable/)
  assert.equal(await read('same', () => 'recovered'), 'recovered')
})

test('Only narrow literal text searches can share a candidate scan', async () => {
  const options = term => ({ term, batch: 1, includeApproval: true })
  const terms = ['café', '91 1234', 'ab|cd', 'a.*b', 'alpha?', 'a(b)', 'short+', 'xy', 'a'.repeat(81), 'first']
  let scans = 0
  const db = {
    query: async () => [[{ isolation: 'REPEATABLE-READ' }]],
    execute: async (_, params) => {
      scans++
      assert.deepEqual(params, ['abc1|abc2|abc3', 'abc1|abc2|abc3'])
      return [[{ id: 'T', customer: 'C' }]]
    },
  }
  const load = ticketSearchBatch(db, async (search, connection, keys) => {
    assert.equal(connection, db)
    return { term: search.term, ids: keys?.ids }
  })
  const pages = await Promise.all([...terms, 'abc1', 'abc2', 'abc3'].map(term => load(options(term))))
  assert.equal(scans, 1)
  assert.deepEqual(pages.slice(0, terms.length), terms.map(term => ({ term, ids: undefined })))
  for (const row of pages.slice(terms.length)) assert.deepEqual(row.ids, ['T'])
  db.query = async () => [[{ isolation: 'READ-COMMITTED' }]]
  const fallback = await Promise.all(['first', 'abc1', 'abc2', 'abc3'].map(term => load(options(term))))
  assert.equal(scans, 1)
  assert.ok(fallback.every(row => !row.ids))
})

test('A full candidate list falls back without truncating the original page', async () => {
  let scans = 0
  const db = {
    query: async () => [[{ isolation: 'REPEATABLE-READ' }]],
    execute: async () => {
      scans++
      return [Array.from({ length: 257 }, (_, i) => ({ id: 'T' + i, customer: 'C' + i }))]
    },
  }
  const load = ticketSearchBatch(db, async (search, connection, keys) => {
    assert.equal(connection, db)
    assert.equal(keys, undefined)
    return { term: search.term, total: 500 }
  })
  const rows = await Promise.all(['first', 'customer', 'other', 'third'].map(term =>
    load({ batch: 1, includeApproval: true, term })))
  assert.equal(scans, 1)
  assert.ok(rows.every(row => row.total === 500))
})
