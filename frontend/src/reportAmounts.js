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

const currency = new Intl.NumberFormat('en-IN', {
  style: 'currency',
  currency: 'INR',
})

function amountInWords(total) {
  const rupees = Math.floor(total / 100)
  const paise = total % 100
  const whole = inWords(rupees) + (rupees === 1 ? ' Rupee' : ' Rupees')
  if (!paise) return whole + ' Only'

  const fraction = inWords(paise) + (paise === 1 ? ' Paisa' : ' Paise')
  return whole + ' and ' + fraction + ' Only'
}

export function reportAmounts(charges, includeGST) {
  if (charges === '') return { base: '', gst: '', total: '', words: '' }

  // Calculate in integer paise and round the tax once.
  if (!/^(?:\d+(?:\.\d{0,2})?|\.\d{1,2})$/.test(charges)) return null
  const base = Math.round(Number(charges) * 100)
  if (!Number.isSafeInteger(base * 118)) return null

  const gst = includeGST ? Math.round(base * 18 / 100) : 0
  const total = base + gst
  return {
    base: currency.format(base / 100),
    gst: includeGST ? currency.format(gst / 100) : '',
    total: currency.format(total / 100),
    words: amountInWords(total),
  }
}
