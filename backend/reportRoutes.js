import { readFile } from 'node:fs/promises'
import { isDeepStrictEqual } from 'node:util'
import { ticketProducts } from './products/tickets.js'
import { generation, reportState, transaction } from './recordVersions.js'
import { reviewedReport, signedReport } from './signing/snapshot.js'
import { fields, validateSubmission } from './signing/validation.js'
import { sameReportProducts, storeReport, validateReport } from './serviceReports.js'

const changedReport = 'The ticket or report changed. Reopen the ticket before saving.'

export function registerReports(app, db, { check, checkVersion, missingTicket, signatures }) {
  app.get('/api/tickets/:id/report', async (req, res) => {
    const state = await reportState(db, req.params.id)
    check(state, missingTicket, 404)
    const expected = req.get('X-Ticket-Generation')
    check(!expected || expected === generation(state.ticket), changedReport, 409)
    res.set('X-Record-Version', state.version)
    if (req.query.view === 'stamp') {
      // Keep the company seal out of public assets and signed report snapshots.
      check(state.details?.signed, 'A signed service report is required.', 409)
      checkVersion(req, state.version, 'Reopen the signed report before applying the stamp.')
      const image = await readFile(new URL('./service-report-stamp.png', import.meta.url))
        .catch(() => null)
      check(image, 'The company stamp is unavailable.', 503)
      return res.json({ stamp: 'data:image/png;base64,' + image.toString('base64') })
    }
    if (req.query.view === 'signing') {
      const correction = await signatures?.reportCorrection?.(state)
      return res.json({ report: state.details, correction })
    }
    res.json(state.details)
  })

  // Lock the parent even on first save, when no service_reports row exists yet.
  async function writeReport(req, res, save) {
    const id = req.params.id
    const version = await transaction(db, async connection => {
      const state = await reportState(connection, id, true)
      check(state, missingTicket, 404)
      check(!state.details?.signed, 'This signed report is locked. Reopen it to view the signed copy.', 409)
      checkVersion(req, state.version, changedReport)
      await save(connection, state)
      return (await reportState(connection, id, true)).version
    })
    res.set('X-Record-Version', version).status(204).end()
  }

  app.patch('/api/tickets/:id/report', async (req, res) => {
    if (req.body?.signature !== undefined) {
      const { report, signature, reviewed } = req.body
      fields(req.body, ['report', 'signature', 'reviewed'])
      const input = validateSubmission('sign', signature)
      return saveDetails(req, res, report, { input, reviewed })
    }
    const { report, rating } = req.body ?? {}
    check([1, 2, 3, 4, 5].includes(rating), 'Choose 1 to 5 stars.')
    await writeReport(req, res, async (connection, { details }) => {
      check(details && isDeepStrictEqual(details, report), changedReport, 409)
      await connection.execute(
        `UPDATE service_reports SET details = JSON_SET(details, '$.rating', CAST(? AS UNSIGNED))
       WHERE ticketId = ?`,
        [rating, req.params.id],
      )
    })
  })

  app.put('/api/tickets/:id/report', (req, res) => saveDetails(req, res, req.body))

  async function saveDetails(req, res, report, signing) {
    const error = validateReport(report)
    check(!error, error)
    await writeReport(req, res, async (connection, { ticket, details }) => {
      const prices = report.pricing?.products
      const previous = details?.pricing?.products
      // Keep historical prices attached to their original product descriptions and quantities.
      if (prices && (!previous || !sameReportProducts(prices, previous))) {
        const products = await ticketProducts(connection, ticket)
        check(sameReportProducts(prices, products), 'Ticket products changed. Reopen the ticket.', 409)
      }
      if (signing) {
        // Only store the server reconstruction, never the browser's copy.
        const review = await reviewedReport(connection, ticket, report)
        check(isDeepStrictEqual(JSON.parse(JSON.stringify(review.snapshot)), signing.reviewed), changedReport, 409)
        report = signedReport(report, review, signing.input)
      }
      await storeReport(connection, ticket.id, report)
    })
  }
}
