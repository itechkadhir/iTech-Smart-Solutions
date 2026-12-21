import { test } from 'node:test'
import assert from 'node:assert/strict'
import { today, shiftDate } from '../../shared/tc/model.mjs'

test('Kolkata midnight and New York spring gap and repeated fall hour', (t) => {
  const first = Date.parse('2026-01-01T18:29:59Z')
  t.mock.timers.enable({ apis: ['Date'], now: first })
  assert.equal(today('Asia/Kolkata'), '2026-01-01')
  t.mock.timers.tick(1000)
  assert.equal(today('Asia/Kolkata'), '2026-01-02')
  const zone = 'America/New_York'
  const clock = new Intl.DateTimeFormat('en-GB', {
    timeZone: zone,
    hour: '2-digit',
    minute: '2-digit',
  })
  for (const [instant, before, after] of [
    ['2026-03-08T06:59:59Z', '01:59', '03:00'],
    ['2026-11-01T05:59:59Z', '01:59', '01:00'],
  ]) {
    t.mock.timers.setTime(Date.parse(instant))
    const day = today(zone)
    assert.equal(clock.format(new Date()), before)
    t.mock.timers.tick(1000)
    assert.equal(clock.format(new Date()), after)
    assert.equal(today(zone), day)
    assert.equal(shiftDate(day, 1), day === '2026-03-08' ? '2026-03-09' : '2026-11-02')
  }
})
