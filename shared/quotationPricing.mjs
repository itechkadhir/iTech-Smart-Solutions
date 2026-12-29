// 1: grouped GST, 2: line GST, 3: line GST with a diminishing balance for discounts.
export const pricingVersion = 3

// The money entered by the user is authoritative. A reverse-priced line's
// two-decimal unit price is only a display value, not its calculation base.
function samePrices(left, right) {
  return Number(left.discount || 0) === Number(right.discount || 0) &&
    left.items.length === right.items.length && left.items.every((item, index) => {
      const saved = right.items[index]
      return Number(item.quantity) === Number(saved.quantity) &&
        Boolean(item.inclusive) === Boolean(saved.inclusive) &&
        (item.inclusiveAmount !== undefined) === (saved.inclusiveAmount !== undefined) &&
        Number(item.inclusiveAmount ?? item.price) === Number(saved.inclusiveAmount ?? saved.price) &&
        item.sgst === saved.sgst && item.cgst === saved.cgst && (item.igst ?? 0) === (saved.igst ?? 0)
    })
}

// Only a saved record can carry forward the old rounding policy or an issued
// total. Comparing with the original also handles reverting an unsaved edit.
export function priceRevision(draft, saved) {
  const { totalPaise, ...quote } = draft
  const issued = saved?.pricingVersion ?? 1
  if (saved && (issued === 1 || issued === 2) && samePrices(quote, saved)) {
    if (issued === 1 && saved.totalPaise != null) quote.totalPaise = Number(saved.totalPaise)
    return { ...quote, pricingVersion: issued }
  }
  return { ...quote, pricingVersion }
}

// Reverse GST on the whole product line. Rounding the unit first can lose paise.
export function reverseAmounts(gross, quantity, sgst, cgst) {
  const rate = sgst + cgst
  const tax = Math.round(gross * rate / (100 + rate))
  const amount = gross - tax
  const unit = Math.round(amount / quantity)
  return { amount, unit, tax, price: (unit / 100).toFixed(2) }
}
