import { createHash } from 'node:crypto'
import { linkedTickets } from './customerLookup.js'
import { ticketProducts } from './products/tickets.js'
import { checkVersion, customerVersion, ticketVersion, transaction } from './recordVersions.js'
import { hasEarlierRecords, linkedQuotationKeys } from './quotationLinks.js'
import { currentAmc } from './amcCoverage.js'

// A saved draft, expired invitation or partially signed document also carries history.
// Select only keys and revision metadata. Never transfer drawing data, tokens or PDF bytes.
const dependencies = [
  ['signatures', 'ticket_signatures', 'signedAt'],
  ['signatures', 'ticket_engineer_signatures', 'contentVersion'],
  ['approvals', 'ticket_approvals', "CONCAT_WS('/',id,signedAt)"],
  ['reports', 'service_reports', 'updatedAt'],
  ['receipts', 'product_receipts', 'revision'],
  ['challans', 'delivery_challans', 'revision'],
  ['challans', 'project_delivery_challans', "CONCAT(id,'/',revision)"],
  ['contracts', 'amc_contracts', 'revision'],
]

const references = dependencies.map(([kind, table, revision]) =>
  `SELECT '${kind}' AS kind, ticketId, CAST(${revision} AS CHAR) AS revision
     FROM ${table} WHERE ticketId IN (?)`,
).join(' UNION ALL ') + ' ORDER BY kind, ticketId, revision'

async function impact(connection, customer, key, recordVersion, ids) {
  const counts = {
    tickets: customer ? ids.length : 0, signatures: 0, approvals: 0, reports: 0,
    receipts: 0, challans: 0, contracts: 0, quotations: 0,
  }
  const hash = createHash('sha256')
  hash.update(JSON.stringify([customer, key, recordVersion, ids]))
  const earlier = ids.length && await hasEarlierRecords(connection)
  for (let i = 0; i < ids.length; i += 100) {
    const batch = ids.slice(i, i + 100)
    const [records] = await connection.query(references, dependencies.map(() => batch))
    const quotations = await linkedQuotationKeys(connection, batch, earlier)
    for (const row of records) counts[row.kind]++
    counts.quotations += quotations.length
    hash.update(JSON.stringify([records, quotations]))
  }
  const action = Object.values(counts).some(Boolean) ? 'archive' : 'delete'
  return { counts, action, impactVersion: hash.digest('hex') }
}

export function registerProtection(app, db, check) {
  for (const customer of [true, false]) {
    const table = customer ? 'customers' : 'tickets'
    const key = customer ? 'serial' : 'id'
    const path = '/api/' + table + '/:' + key
    const active = `${key}=? AND archivedAt IS NULL`

    async function review(connection, req, lock) {
      // Take the parent lock before any consistent read. Foreign key inserts and
      // new links must wait until we have checked all dependencies and committed.
      const [[row]] = await connection.execute(
        `SELECT * FROM ${table} WHERE ${active}${lock ? ' FOR UPDATE' : ''}`,
        [req.params[key]],
      )
      check(row, (customer ? 'Customer' : 'Ticket') + ' no longer exists. Refresh the page.', 404)
      const ids = customer ? await linkedTickets(connection, row.serial, lock) : [row.id]
      const version = customer
        ? customerVersion(row)
        : ticketVersion(await currentAmc(connection, row, lock), await ticketProducts(connection, row))
      checkVersion(req, version)
      return impact(connection, customer, row[key], version, ids)
    }

    app.get(path + '/delete-impact', async (req, res) => {
      res.json(await transaction(db, connection => review(connection, req, false)))
    })

    app.delete(path, async (req, res) => {
      await transaction(db, async connection => {
        const { action, impactVersion } = await review(connection, req, true)
        // A pre-upgrade request can only delete an unlinked record. It never
        // implies permission to archive, or to remove any customer history.
        if (action === 'archive' || req.body?.action !== undefined || req.body?.impactVersion !== undefined) {
          check(req.body?.action === action && req.body?.impactVersion === impactVersion,
            'Record or linked history changed. Reopen the confirmation to review it.', 409)
        }
        const statement = action === 'archive'
          ? `UPDATE ${table} SET archivedAt=UTC_TIMESTAMP(6)`
          : `DELETE FROM ${table}`
        const [result] = await connection.execute(`${statement} WHERE ${active}`, [req.params[key]])
        check(result.affectedRows === 1, 'Record changed. Refresh and try again.', 409)
      })
      res.status(204).end()
    })
  }
}
