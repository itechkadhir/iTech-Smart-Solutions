import { frameTermsPage } from './documentMarks.js'

// Never substitute a display copy for a different revision of the agreed terms.
export async function loadCompactTerms(PDFDocument, display, version) {
  const terms = await PDFDocument.load(display, { updateMetadata: false })
  if (terms.getPageCount() !== 1 || terms.getSubject() !== 'sha256:' + version)
    throw Error('Terms display copy does not match the original')
  return terms
}

export async function appendAmcPages({ PDFDocument, rgb }, body, original, version, display) {
  const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', original))
  if (Array.from(hash, b => b.toString(16).padStart(2, '0')).join('') !== version)
    throw Error('AMC terms version mismatch')
  const doc = await PDFDocument.load(body, { updateMetadata: false })
  const terms = await loadCompactTerms(PDFDocument, display, version)
  const [page] = await doc.copyPages(terms, [0])
  frameTermsPage(page, rgb(0, 0, 0))
  doc.addPage(page)
  return doc.save({ useObjectStreams: false })
}
