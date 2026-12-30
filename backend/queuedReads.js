import { channel } from 'node:diagnostics_channel'

const sharedRead = channel('itech.shared-read')

// Create one queue per operation and database. A request can join only a
// batch that has not started reading. Never reuse a snapshot after a save.
// The next batch waits for the previous one, including when it fails.
export function queuedReads() {
  const active = new Map()
  return function read(options, load) {
    const key = JSON.stringify(options)
    const previous = active.get(key)
    if (previous?.pending) {
      sharedRead.publish()
      return previous.result
    }
    const batch = { pending: true }
    const run = async () => {
      batch.pending = false
      try {
        return await load()
      } finally {
        if (active.get(key) === batch) active.delete(key)
      }
    }
    active.set(key, batch)
    batch.result = previous ? previous.result.then(run, run) : Promise.resolve().then(run)
    return batch.result
  }
}
