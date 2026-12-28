import { registerDocumentEmail } from './documentEmail.js'
import { reportState } from './reportSignatures.js'
import { ticketProducts } from './products/tickets.js'
import { ticketVersion, transaction } from './recordVersions.js'
import { renderReceipt } from './signing/pdf.js'
import { reportDefinition } from '../frontend/src/reportDefinition.js'

export function registerReportEmail(app, db, validation) {
  const { check } = validation
  async function signed(connection, id, revision, lock) {
    const { state } = await reportState(connection, id, check, lock)
    check(state.version === revision, 'Report changed. Reopen it before sending.', 409)
    const { report, signatures, snapshot } = state
    check(
      signatures?.customer && signatures.engineer,
      'Save both report signatures before sending.',
      409,
    )
    check(
      !report.callStatus || report.callStatus === 'Completed',
      'Only completed service reports can be emailed.',
      409,
    )
    const [[ticket]] = await connection.execute('SELECT * FROM tickets WHERE id=?', [id])
    ticket.products = await ticketProducts(connection, ticket)
    return { ticket, report, signatures, snapshot, source: ticketVersion(ticket, ticket.products) }
  }

  registerDocumentEmail(app, db, validation, {
    path: '/api/tickets/:id/report/email',
    label: 'Service report',
    transport: () => app.locals.reportTransport,
    saved: (connection, id, revision, lock) =>
      lock
        ? signed(connection, id, revision, true)
        : transaction(connection, (tx) => signed(tx, id, revision, false)),
    filenameFor: ({ report, ticket }) =>
      'Service-Report-' + (report.serial || ticket.id).replace(/[^\w.-]+/g, '-') + '.pdf',
    pdf: ({ ticket, report, signatures, snapshot }) =>
      renderReceipt(
        reportDefinition(
          ticket,
          report,
          snapshot.amounts,
          undefined,
          snapshot.terms,
          signatures.customer,
          signatures.engineer,
        ),
      ),
  })
}
