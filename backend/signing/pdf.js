import { createRequire } from 'node:module'
import { readFileSync } from 'node:fs'
import { PDFDocument, StandardFonts, rgb } from 'pdf-lib'
import { reportDefinition } from '../../frontend/src/reportDefinition.js'
import { appendAmcPages } from '../../frontend/src/amcPdfPages.js'

const frontend = createRequire(new URL('../../frontend/package.json', import.meta.url))
const pdfMake = frontend('pdfmake')
const font = (name) =>
  frontend.resolve('@fontsource/noto-serif/files/noto-serif-' + name + '-normal.woff')
const regular = font('latin-400')
const bold = font('latin-700')
const currency = font('latin-ext-700')
const { Roboto } = frontend('pdfmake/fonts/Roboto')
const logoPath = new URL('../../frontend/src/assets/itech-smart.png', import.meta.url)
const logo = 'data:image/png;base64,' + readFileSync(logoPath).toString('base64')

pdfMake.setUrlAccessPolicy(() => false)
pdfMake.setLocalAccessPolicy((path) => [regular, bold, currency, Roboto.normal, Roboto.bold].includes(path))
pdfMake.addFonts({
  Serif: { normal: regular, bold },
  Roboto: { normal: Roboto.normal, bold: Roboto.bold },
  Currency: { normal: currency, bold: currency },
})

export async function renderReceipt(definition) {
  const { amcVersion, ...body } = definition
  if (process.env.ITECH_SYNTHETIC === '1') body.watermark = { text: 'DEMO ONLY', opacity: 0.12 }
  const bytes = await pdfMake.createPdf({ ...body, images: { logo } }).getBuffer()
  if (!amcVersion) return bytes
  const terms = readFileSync(new URL('../amcTerms.pdf', import.meta.url))
  const display = readFileSync(new URL('../../frontend/src/assets/terms/amcTerms.pdf', import.meta.url))
  return Buffer.from(await appendAmcPages({ PDFDocument, rgb }, bytes, terms, amcVersion, display))
}

export async function preparePdf({ ticket, report, amounts, terms }) {
  const definition = reportDefinition(ticket, report, amounts, logo, terms)
  let anchor
  definition.pageBreakBefore = (node) => {
    if (node.id === 'signature-space') {
      const { pageNumber, top, left } = node.startPosition
      anchor = { page: pageNumber - 1, top, left, layout: 'customer-left' }
    }
    return false
  }
  const pdf = await renderReceipt(definition)
  if (!anchor || anchor.top < 42 || anchor.top > 720)
    throw Error('Invalid signature bounds')
  return { pdf, anchor }
}

export async function stampPdf(original, anchor, input, reference, now) {
  // Stamp only the reserved area of the stored bytes, never a regenerated ticket.
  const doc = await PDFDocument.load(original, { updateMetadata: false })
  const page = doc.getPage(anchor.page)
  const y = page.getHeight() - anchor.top
  const points = input.strokes.flat()
  const xs = points.map((point) => point[0])
  const ys = points.map((point) => point[1])
  const left = Math.min(...xs)
  const top = Math.min(...ys)
  const scale = Math.min(
    0.5,
    126 / Math.max(1, Math.max(...xs) - left),
    38 / Math.max(1, Math.max(...ys) - top),
  )
  const point = ([x, py]) => ({
    x: anchor.left + (x - left) * scale,
    y: y - 3 - (py - top) * scale,
  })
  for (const stroke of input.strokes) {
    for (let i = 1; i < stroke.length; i++) {
      page.drawLine({
        start: point(stroke[i - 1]),
        end: point(stroke[i]),
        thickness: 1.2,
        lineCap: 1,
      })
    }
  }
  const font = await doc.embedFont(StandardFonts.TimesRoman)
  const name = input.name.replace(/\s+/gu, ' ')
  const label = [...name].every((c) => font.getCharacterSet().includes(c.codePointAt(0)))
    ? name
    : ''
  const stacked = anchor.layout === 'customer-left'
  const lines = [
    ...(!stacked ? ['Electronic acknowledgement'] : []),
    label,
    (stacked ? 'Signed at: ' : '') + now.slice(0, 19) + ' UTC',
    'Ref. ' + reference,
  ]
  lines.forEach((text, index) => {
    if (!text) return
    const size = Math.min(8, (165 * 8) / font.widthOfTextAtSize(text, 8))
    page.drawText(text, { font, x: anchor.left + (stacked ? 0 : 136), y: y - (stacked ? 56 : 8) - index * 11, size })
  })
  return Buffer.from(await doc.save())
}
