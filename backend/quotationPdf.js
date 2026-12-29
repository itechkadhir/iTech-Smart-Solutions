import { readFileSync } from 'node:fs'
import { quoteTotals } from '../frontend/src/quotation.js'
import { quotationDefinition } from '../frontend/src/quotationDefinition.js'
import { appendTerms, frame, mark } from './receiptPdf.js'
import { renderReceipt } from './signing/pdf.js'

const terms = new URL('./quotationTermsCompact.pdf', import.meta.url)
const upi = new URL('./quotationUpi.jpg', import.meta.url)

export async function renderQuotation(quote, print = false) {
  const totals = quoteTotals(quote)
  if (totals.error) throw Object.assign(new Error(totals.error), { publicMessage: totals.error, status: 400 })
  const definition = quotationDefinition(quote, totals, {
    frame, signature: quote.signature && mark(quote.signature),
    qr: process.env.ITECH_SYNTHETIC === '1' ? null : 'data:image/jpeg;base64,' + readFileSync(upi).toString('base64'),
  })
  return appendTerms(await renderReceipt(definition), terms, print)
}
