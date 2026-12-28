const rangeFormat = new Intl.DateTimeFormat('en-GB', {
  day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC',
})

export function calendarRange(first, last) {
  return rangeFormat.formatRange(new Date(first), new Date(last))
}

export function zoneClock(timeZone) {
  const format = new Intl.DateTimeFormat('en-GB', {
    hour: '2-digit', minute: '2-digit', hourCycle: 'h23', timeZone,
  })
  const name = timeZoneName => new Intl.DateTimeFormat('en-IN', { timeZone, timeZoneName })
    .formatToParts(new Date()).find(part => part.type === 'timeZoneName').value
  return {
    short: name('short'),
    long: name('long'),
    minute() {
      const [hour, minute] = format.format(new Date()).split(':')
      return Number(hour) * 60 + Number(minute)
    },
  }
}

export function eventTimes({ start, end, continued }) {
  if (start === null) return 'All day'
  const suffix = n => n % 1440 < 720 ? 'AM' : 'PM'
  const time = n => (Math.floor(n / 60) % 12 || 12) + ':' + String(n % 60).padStart(2, '0')
  return (continued ? 'Continues · ' : '') + time(start) +
    (suffix(start) === suffix(end) ? '' : ' ' + suffix(start)) + ' – ' + time(end) + ' ' + suffix(end)
}

// Split each cluster of simultaneous events into independently clickable columns.
export function positionEvents(events) {
  const sorted = events.filter(item => item.start !== null).sort((a, b) => a.start - b.start)
  const positions = new Map()
  let cluster = []
  let ends = []
  function finish() {
    for (const [event, lane] of cluster) positions.set(event, { lane, lanes: ends.length })
    cluster = []
    ends = []
  }
  for (const event of sorted) {
    if (ends.every(end => end <= event.start)) finish()
    let lane = ends.findIndex(end => end <= event.start)
    if (lane === -1) lane = ends.length
    ends[lane] = Math.max(event.end, event.start + 30)
    cluster.push([event, lane])
  }
  finish()
  return positions
}

// Keep the normal time scale except where wrapped cards need extra room.
// All visible days, the clock marker and the drop slots share this scale.
export function calendarScale(groups) {
  const offsets = new Float64Array(1441)
  const sorted = [...groups].sort((a, b) => a.end - b.end)
  let index = 0
  for (let minute = 1; minute <= 1440; minute++) {
    offsets[minute] = offsets[minute - 1] + 1.2
    while (sorted[index]?.end === minute) {
      const { start, height } = sorted[index++]
      offsets[minute] = Math.max(offsets[minute], offsets[start] + height)
    }
  }
  // Keep the scroll anchor in the same half hour across resizes and view changes.
  return {
    offsets,
    toPixels(normal) {
      const slot = Math.min(47, Math.floor(normal / 36)) * 30
      return offsets[slot] + (normal - slot * 1.2) / 36 * (offsets[slot + 30] - offsets[slot])
    },
    fromPixels(y) {
      let slot = 0
      while (slot < 1410 && offsets[slot + 30] <= y) slot += 30
      return slot * 1.2 + 36 * (y - offsets[slot]) / (offsets[slot + 30] - offsets[slot])
    },
  }
}

export function fitTimedEvents(timeline, entries, updateScale) {
  entries.sort((a, b) => b.start - a.start || a.lane - b.lane)
  const columns = [...timeline.querySelectorAll('.day')]
  const hours = timeline.querySelector('.hours')
  function layout() {
    const width = columns[0].clientWidth
    if (!width) return
    const groups = []
    // Work backwards so a stacked card stops before the next start in its day.
    const next = new Map()
    for (const entry of entries) {
      const { card, start, end, lanes, date } = entry
      const stacked = lanes > 1 && width / lanes < 150
      card.classList.toggle('stacked', stacked)
      card.style.height = 'auto'
      const following = next.get(date)
      if (stacked && following?.start === start) {
        following.cards.push(card)
        following.end = Math.min(following.end, end)
        continue
      }
      const group = {
        start, end: stacked && following ? Math.min(following.start, end) : end,
        cards: [card],
      }
      groups.push(group)
      next.set(date, group)
    }
    for (const group of groups) {
      group.heights = group.cards.map(card => Math.ceil(card.getBoundingClientRect().height) + 6)
      group.height = group.heights.reduce((sum, height) => sum + height, 0)
    }
    const scale = calendarScale(groups)
    const { offsets } = scale
    for (const { start, end, cards, heights } of groups) {
      let y = offsets[start]
      cards.forEach((card, i) => {
        const bottom = i === cards.length - 1 ? offsets[end] : y + heights[i]
        card.style.top = y + 3 + 'px'
        card.style.height = bottom - y - 6 + 'px'
        y = bottom
      })
    }
    for (const column of columns) {
      column.style.height = offsets[1440] + 'px'
      for (const slot of column.querySelectorAll('.slot')) {
        const start = Number(slot.dataset.slot)
        slot.style.height = offsets[start + 30] - offsets[start] + 'px'
      }
    }
    for (let i = 0; i < 24; i++) {
      hours.children[i].style.height = offsets[i * 60 + 60] - offsets[i * 60] + 'px'
    }
    updateScale(scale)
  }
  const observer = new ResizeObserver(layout)
  observer.observe(timeline)
  document.fonts.addEventListener('loadingdone', layout)
  layout()
  return () => {
    observer.disconnect()
    document.fonts.removeEventListener('loadingdone', layout)
  }
}
