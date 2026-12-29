async function printCopy(blob) {
  // Preserve the original signed bytes for viewing and export.
  const { PDFDocument } = await import('pdf-lib')
  const pdf = await PDFDocument.load(await blob.arrayBuffer(), { updateMetadata: false })
  pdf.catalog.set(pdf.context.obj('OpenAction'), pdf.context.obj({ S: 'Named', N: 'Print' }))
  return new Blob([await pdf.save({ useObjectStreams: false })], { type: 'application/pdf' })
}

export async function savedDocumentPdf(path, { revision, key, label, refresh, print }) {
  const query = new URLSearchParams({ revision })
  if (key) query.set('key', key)
  const response = await fetch('/api' + path + '/pdf?' + query)
  if (response.status === 409 || response.status === 404) {
    refresh()
    throw new Error(`The ${label} changed. Check the updated ${label} and try again.`)
  }
  if (!response.ok || !response.headers.get('content-type')?.includes('application/pdf')) {
    throw new Error(`Could not load the ${label} PDF. Please try again.`)
  }
  const blob = await response.blob()
  return print ? printCopy(blob) : blob
}
