import { readFileSync } from 'node:fs'
import { basename } from 'node:path'
import { PDFDocument, rgb } from 'pdf-lib'
import { frameTermsPage } from '../frontend/src/documentMarks.js'

// Keep the signed source files intact. Cache one display copy per template,
// invalidating it whenever the source bytes change.
const copies = new Map()

export async function borderedTerms(file, original = readFileSync(file)) {
  const name = basename(file.pathname)
  const cached = copies.get(name)
  if (cached?.original.equals(original)) return cached.bytes

  const pdf = await PDFDocument.load(original, { updateMetadata: false })
  for (const page of pdf.getPages()) {
    // These three Letter templates have text inside the 33 pt inner rule.
    // Leave the original line wrapping and page breaks intact.
    if (name === 'newProductTerms.pdf') {
      page.scaleContent(0.96, 0.96)
      page.translateContent(18, 16)
    } else if (name === 'productReceiptTerms.pdf') {
      page.translateContent(9, -6)
    } else if (name === 'quotationTerms.pdf') {
      page.translateContent(-3, -6)
    }
    // Start a fresh stream outside any transforms applied to the text.
    page.resetPosition()
    frameTermsPage(page, rgb(0, 0, 0))
  }
  const bytes = Buffer.from(await pdf.save())
  copies.set(name, { original, bytes })
  return bytes
}

export async function sendTerms(res, file) {
  res.type('application/pdf').send(await borderedTerms(file))
}
