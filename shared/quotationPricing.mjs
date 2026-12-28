// Reverse GST on the whole product line. Rounding the unit first can lose paise.
export function reverseAmounts(gross, quantity, sgst, cgst) {
  const rate = sgst + cgst
  const tax = Math.round(gross * rate / (100 + rate))
  const amount = gross - tax
  const unit = Math.round(amount / quantity)
  return { amount, unit, tax, price: (unit / 100).toFixed(2) }
}
