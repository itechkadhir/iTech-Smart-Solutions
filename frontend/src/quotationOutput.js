export async function quotationOutput(action, quote, totals) {
  if (totals.error) throw new Error(totals.error)
  const viewer = action === 'download' ? null : window.open('', '_blank')
  if (action !== 'download' && !viewer) throw new Error('Allow pop-ups or use Export PDF.')
  try {
    const { quotationPdf } = await import('./quotationPdf.js')
    const url = URL.createObjectURL(await quotationPdf(quote, action === 'print'))
    setTimeout(() => URL.revokeObjectURL(url), 60000)
    if (viewer) viewer.location.replace(url)
    else {
      const link = document.createElement('a')
      link.href = url
      link.download = 'Quotation-' + quote.number.replace(/[^\w.-]+/g, '-') + '.pdf'
      link.click()
    }
  } catch (error) {
    viewer?.close()
    if (error instanceof Error) throw error
    throw new Error('Unable to prepare this quotation. Please try again.')
  }
}
