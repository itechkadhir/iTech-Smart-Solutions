import { priceValue } from '../../shared/reports/reportPricing.mjs'

export * from '../../shared/reports/reportPricing.mjs'

export function reportTaxLabel({ sgst, cgst, tax118 }) {
  if (tax118) return 'Tax (1.18%)'
  if (sgst === cgst) return 'GST (18%)'
  return sgst ? 'SGST (' + sgst + '%)' : 'CGST (' + cgst + '%)'
}

export function setReportGST(line, checked) {
  const rate = checked ? 9 : 0
  // Keep the displayed base price even when the last edit was tax-inclusive.
  const base = priceValue(line, false)
  return {
    ...line,
    ...(line.inclusive && base ? { price: base, inclusive: false } : {}),
    sgst: rate,
    cgst: rate,
    tax118: false,
  }
}
