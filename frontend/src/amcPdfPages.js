import { frameTermsPage } from './documentMarks.js'

// Verify the original before adding a border to each copy.
export async function appendAmcPages({ PDFDocument, rgb }, body, original, version) {
  const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', original))
  if (Array.from(hash, b => b.toString(16).padStart(2, '0')).join('') !== version)
    throw Error('AMC terms version mismatch')
  const doc = await PDFDocument.load(body, { updateMetadata: false })
  const terms = await PDFDocument.load(original)
  const pages = await doc.copyPages(terms, terms.getPageIndices())
  for (const page of pages) {
    frameTermsPage(page, rgb(0, 0, 0))
    doc.addPage(page)
  }
  return doc.save({ useObjectStreams: false })
}
