import assert from 'node:assert/strict'
import { test } from 'node:test'
import { calendarScale } from '../../frontend/src/tc/calendar.mjs'

test('three-day rows grow only when the cards need more than the normal time scale', () => {
  const { offsets } = calendarScale([
    { start: 630, end: 660, height: 90 },
    { start: 600, end: 630, height: 140 },
    { start: 600, end: 630, height: 80 },
    { start: 600, end: 660, height: 200 },
  ])
  assert.equal(Math.round(offsets[600]), 720)
  assert.equal(Math.round(offsets[630] - offsets[600]), 140)
  assert.equal(Math.round(offsets[660] - offsets[630]), 90)
  assert.equal(Math.round(offsets[690] - offsets[660]), 36)
})

test('resizing preserves scroll position through expanded slots and midnight', () => {
  const scale = calendarScale([
    { start: 0, end: 10, height: 100 },
    { start: 1439, end: 1440, height: 76 },
  ])
  for (const position of [0, 12, 36, 648, 1692, 1710, 1728]) {
    assert.ok(Math.abs(scale.fromPixels(scale.toPixels(position)) - position) < 0.001)
  }
  assert.equal(scale.toPixels(1728), scale.offsets[1440])
})
