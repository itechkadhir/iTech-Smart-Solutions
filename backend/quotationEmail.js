import { registerDocumentEmail } from './documentEmail.js'
import { decode } from './signing/validation.js'

export function registerQuotationEmail(app, db, validation, pdf) {
  const { check } = validation
  async function saved(connection, id, revision, lock = false) {
    check(Number.isSafeInteger(revision) && revision > 0, 'Save and sign this quotation first.', 409)
    const [[row]] = await connection.execute(
      'SELECT details FROM quotation_records WHERE id=? AND revision=?' + (lock ? ' FOR UPDATE' : ''),
      [id, revision],
    )
    check(row, 'Quotation changed or was deleted. Reopen it from history.', 409)
    const quote = decode(row.details)
    check(
      quote.signature?.strokes?.length && quote.signer,
      'Save the authorized signature before sending.',
      409,
    )
    return quote
  }

  registerDocumentEmail(app, db, validation, {
    path: '/api/quotations/:id/email',
    label: 'Quotation',
    saved,
    pdf,
    filenameFor: (quote) => 'Quotation-' + quote.number.replace(/[^\w.-]+/g, '-') + '.pdf',
    transport: () => app.locals.quotationTransport,
    recordSent: (connection, id, revision, emailedAt) =>
      connection.execute(
        "UPDATE quotation_records SET details=JSON_SET(details,'$.emailedAt',?), updatedAt=updatedAt WHERE id=? AND revision=?",
        [emailedAt, id, revision],
      ),
  })
}
