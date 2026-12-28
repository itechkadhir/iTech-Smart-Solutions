export async function quotationPdf(quote, print) {
  const response = await fetch('/api/quotations/pdf', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ quote, print }),
  })
  if (!response.ok || !response.headers.get('content-type')?.includes('application/pdf')) {
    const result = await response.json().catch(() => null)
    throw new Error(result?.error || 'Could not create the quotation PDF. Check the local API.')
  }
  return response.blob()
}
