const small = [
  'Zero', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight',
  'Nine', 'Ten', 'Eleven', 'Twelve', 'Thirteen', 'Fourteen', 'Fifteen',
  'Sixteen', 'Seventeen', 'Eighteen', 'Nineteen',
]

const tens = [
  '', '', 'Twenty', 'Thirty', 'Forty', 'Fifty', 'Sixty', 'Seventy',
  'Eighty', 'Ninety',
]

const scales = [
  [10000000, 'Crore'],
  [100000, 'Lakh'],
  [1000, 'Thousand'],
  [100, 'Hundred'],
]

function inWords(value) {
  if (value < 20) return small[value]

  const [scale, unit] = scales.find(([size]) => value >= size) ?? [10]
  const count = Math.floor(value / scale)
  const prefix = unit ? inWords(count) + ' ' + unit : tens[count]
  const remainder = value % scale

  return remainder ? prefix + ' ' + inWords(remainder) : prefix
}

export const currency = new Intl.NumberFormat('en-IN', {
  style: 'currency',
  currency: 'INR',
})

export function amountInWords(total) {
  const rupees = Math.floor(total / 100)
  const paise = total % 100
  const whole = inWords(rupees) + (rupees === 1 ? ' Rupee' : ' Rupees')
  if (!paise) return whole + ' Only'

  const fraction = inWords(paise) + (paise === 1 ? ' Paisa' : ' Paise')
  return whole + ' and ' + fraction + ' Only'
}

export function formatTotals(base, tax, advanceAmount) {
  const hasAdvance = advanceAmount != null && advanceAmount !== ''
  const advance = hasAdvance ? Math.round(Number(advanceAmount) * 100) : 0
  if (!Number.isSafeInteger(advance) || advance < 0) return null

  const amounts = { base: '', gst: '', total: '', words: '' }
  if (hasAdvance) amounts.advance = currency.format(advance / 100)
  if (base === null) return amounts

  const total = base + tax
  amounts.base = currency.format(base / 100)
  amounts.gst = tax !== null ? currency.format(tax / 100) : ''
  amounts.total = currency.format(total / 100)
  amounts.words = amountInWords(total)
  if (hasAdvance) amounts.balance = currency.format((total - advance) / 100)
  return amounts
}

export function parsePrice(value) {
  if (typeof value !== 'string' || value.length > 32 ||
      !/^(?:\d+(?:\.\d{0,2})?|\.\d{1,2})$/.test(value)) return null
  const paise = Math.round(Number(value) * 100)
  return Number.isSafeInteger(paise * 118) ? paise : null
}

export function reportAmounts(charges, includeGST, advanceAmount) {
  if (charges === '') return formatTotals(null, null, advanceAmount)
  const base = parsePrice(charges)
  if (base === null) return null
  return formatTotals(base, includeGST ? Math.round(base * 18 / 100) : null, advanceAmount)
}

export function taxRateLabel(key, ...rates) {
  const active = rates.filter(rate => rate > 0)
  return key.toUpperCase() + (active.length ? ' (' + active.join('%, ') + '%)' : '')
}

export function unitAmounts(line) {
  const { price, inclusive, sgst, cgst, tax118 } = line
  const entered = parsePrice(price)
  if (entered === null) return null
  const rate = tax118 ? 118 : sgst + cgst
  const scale = tax118 ? 10000 : 100
  // Preserve the entered side exactly, including inclusive prices that round by a paisa.
  const tax = Math.round(entered * rate / (inclusive ? scale + rate : scale))
  const base = inclusive ? entered - tax : entered
  const taxes = []
  if (tax118) taxes.push(['Tax (1.18%)', tax])
  // Round the combined rate once. Assign any odd paisa to SGST.
  const state = cgst && sgst ? Math.ceil(tax / 2) : sgst ? tax : 0
  if (sgst) taxes.push([taxRateLabel('sgst', sgst), state])
  if (cgst) taxes.push([taxRateLabel('cgst', cgst), tax - state])
  return { base, total: base + tax, taxes }
}
