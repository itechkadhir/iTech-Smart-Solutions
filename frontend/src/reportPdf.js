import pdfMake from 'pdfmake/build/pdfmake'
import regular from '@fontsource/noto-serif/files/noto-serif-latin-400-normal.woff?inline'
import bold from '@fontsource/noto-serif/files/noto-serif-latin-700-normal.woff?inline'
import currency from '@fontsource/noto-serif/files/noto-serif-latin-ext-700-normal.woff?inline'
import logo from './assets/itech-smart.png?inline'
import { reportDefinition } from './reportDefinition.js'
import { ticketDefinition } from './ticketDefinition.js'
import { reportTerms } from './signing/reportView.js'
import { appendAmcPages } from './amcPdfPages.js'
import amcDisplay from './assets/terms/amcTerms.pdf?inline'

pdfMake.addVirtualFileSystem({
  'regular.woff': regular.split(',')[1],
  'bold.woff': bold.split(',')[1],
  'currency.woff': currency.split(',')[1],
})

pdfMake.addFonts({
  Serif: { normal: 'regular.woff', bold: 'bold.woff' },
  Currency: { normal: 'currency.woff', bold: 'currency.woff' },
})

function output({ amcVersion, ...body }) {
  if (globalThis.document?.documentElement.dataset.itechDemo === 'true') {
    body.watermark = { text: 'DEMO ONLY', opacity: 0.12 }
  }
  const pdf = pdfMake.createPdf(body)
  if (!amcVersion) return pdf
  async function getBlob() {
    const [{ PDFDocument, rgb }, bytes, response] = await Promise.all([
      import('pdf-lib'), pdf.getBuffer(), fetch('/api/amc-terms?original=1'),
    ])
    if (!response.ok) throw Error('AMC terms unavailable')
    const merged = await appendAmcPages({ PDFDocument, rgb }, bytes, await response.arrayBuffer(), amcVersion, amcDisplay)
    return new Blob([merged], { type: 'application/pdf' })
  }
  // pdfMake's print and download methods both use getBlob after preparing the stream.
  pdf.getBlob = getBlob
  return pdf
}

export function createReportPdf(ticket, report, amounts, signature, engineerSignature) {
  return output(reportDefinition(ticket, report, amounts, logo, reportTerms(report), signature, engineerSignature))
}

export function createTicketPdf(ticket, amounts, signature, signedAt) {
  return output(ticketDefinition(ticket, amounts, logo, signature, signedAt))
}
