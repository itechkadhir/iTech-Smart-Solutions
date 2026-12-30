import { createHash } from 'node:crypto'
import { renewalKey } from '../shared/amc.mjs'
import { check } from './signing/validation.js'

const previous = "JSON_UNQUOTE(JSON_EXTRACT(details,'$.previous'))"
const customer = "JSON_UNQUOTE(JSON_EXTRACT(details,'$.customer.key'))"
const expiry = "JSON_UNQUOTE(JSON_EXTRACT(details,'$.expiry'))"
const active = "JSON_EXTRACT(details,'$.deletedAt') IS NULL"
const key = number => number?.toUpperCase()

export async function previousExpiry(db, number, owner) {
  if (!number) return
  const [[row]] = await db.execute(
    `SELECT ${expiry} AS expiry FROM amc_contracts WHERE contractNo=?
       AND BINARY ${customer}=BINARY ? AND ${active}`, [number, owner],
  )
  return row?.expiry
}

// Writers lock their own contract (if any), then its ancestors, before the
// transaction's first consistent read. Even renewals of different generations
// serialize on the root. Read only the dates and links, never PDFs or ink.
export async function lockCoverage(db, number, predecessor, owner, validate = check) {
  let root = number
  let priorExpiry
  const seen = new Set([key(number)])
  while (predecessor) {
    const [[parent]] = await db.execute(
      `SELECT contractNo, ${previous} AS predecessor, ${expiry} AS expiry
         FROM amc_contracts WHERE contractNo=? AND BINARY ${customer}=BINARY ? AND ${active}
         FOR UPDATE`, [predecessor, owner],
    )
    validate(parent?.expiry && !seen.has(key(parent.contractNo)),
      'Check the previous AMC number and customer before renewing.', 409)
    priorExpiry ??= parent.expiry
    root = parent.contractNo
    seen.add(key(root))
    predecessor = parent.predecessor
  }
  if (!root) return
  const [rows] = await db.execute(
    `SELECT contractNo, ${previous} AS predecessor,
            JSON_UNQUOTE(JSON_EXTRACT(details,'$.start')) AS start, ${expiry} AS expiry
       FROM amc_contracts WHERE BINARY ${customer}=BINARY ? AND ${active}`, [owner],
  )
  const children = Map.groupBy(rows, row => key(row.predecessor))
  const relatives = []
  const queue = [key(root)]
  const visited = new Set(queue)
  for (const parent of queue) {
    for (const child of children.get(parent) ?? []) {
      validate(!visited.has(key(child.contractNo)), 'Check the linked AMC numbers before renewing.', 409)
      visited.add(key(child.contractNo))
      queue.push(key(child.contractNo))
      if (key(child.contractNo) !== key(number)) relatives.push(child)
    }
  }
  return {
    previousExpiry: priorExpiry,
    validate(from, until) {
      // Registration arrives before the contract editor trims and validates
      // its fields. Compare exactly the dates that will be stored.
      validate(typeof from === 'string' && typeof until === 'string', 'Check the AMC dates.')
      const start = from.trim()
      const end = until.trim()
      validate(!start || !priorExpiry || start > priorExpiry, 'Start the renewal after the previous expiry date.')
      if (!start || !end) return
      for (const row of relatives) {
        if (!row.start || !row.expiry) continue
        if (number && key(row.predecessor) === key(number)) {
          validate(end < row.start, 'Expiry must be before the next renewal starts.', 409)
        }
        validate(end < row.start || start > row.expiry,
          'Another renewal covers these dates. Choose a non-overlapping period.', 409)
      }
    },
  }
}

function fingerprint(d) {
  return createHash('sha256').update(renewalKey(d)).digest('hex')
}

// Existing confirmations predate fingerprints. Keep them for unchanged
// contracts, but never accept a timestamp or fingerprint supplied by a client.
export function confirmedRenewal(d) {
  return d.confirmedAt && (!d.confirmationHash || d.confirmationHash === fingerprint(d))
}

export function confirmRenewal(d, confirmed) {
  check(confirmed === true, 'Confirm the renewal details and AMC terms.')
  d.confirmedAt = new Date().toISOString()
  d.confirmationHash = fingerprint(d)
}
