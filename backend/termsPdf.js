import { readFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { basename } from 'node:path'
import { PageSizes, PDFDocument, rgb } from 'pdf-lib'
import { frameTermsPage } from '../frontend/src/documentMarks.js'
import { loadCompactTerms } from '../frontend/src/amcPdfPages.js'

// Keep the signed source files intact. Cache one display copy per template,
// invalidating it whenever the source bytes change.
const copies = new Map()
const compact = new Set(['amcTerms.pdf', 'newProductTerms.pdf', 'productReceiptTerms.pdf', 'warrantyTerms.pdf'])

export async function borderedTerms(file, original = readFileSync(file)) {
  const name = basename(file.pathname)
  const cached = copies.get(name)
  if (cached?.original.equals(original)) return cached.bytes

  const pdf = compact.has(name)
    ? await loadCompactTerms(PDFDocument,
        readFileSync(new URL('../frontend/src/assets/terms/' + name, import.meta.url)),
        createHash('sha256').update(original).digest('hex'))
    : await PDFDocument.load(original, { updateMetadata: false })
  for (const page of pdf.getPages()) {
    if (name === 'afterServiceTerms.pdf') {
      // The Letter source has enough side margin to center it on A4 at full size.
      const { width, height } = page.getSize()
      const [a4Width, a4Height] = PageSizes.A4
      page.setSize(a4Width, a4Height)
      page.translateContent((a4Width - width) / 2, (a4Height - height) / 2)
      page.resetPosition() // Draw the frame outside the content translation.
    }
    frameTermsPage(page, rgb(0, 0, 0))
  }
  const bytes = Buffer.from(await pdf.save())
  copies.set(name, { original, bytes })
  return bytes
}

export async function sendTerms(res, file) {
  res.type('application/pdf').send(await borderedTerms(file))
}
