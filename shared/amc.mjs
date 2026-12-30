export const categories = ['Comprehensive', 'Non-Comprehensive']

// Match the values the customer reviews, independent of property order,
// money formatting, registration time and the internal signatory.
export function renewalKey(d) {
  const clean = value => String(value ?? '').trim()
  const customer = d.customer ?? {}
  return JSON.stringify([
    d.previous, customer.key, customer.name, customer.mobile, customer.email,
    clean(d.address), clean(d.gst), clean(d.receiver), d.category, d.start, d.expiry,
    Number(d.visits), Number(d.breakdowns),
    d.items.map(item => [
      ...(clean(item.brand) ? [clean(item.brand)] : []), clean(item.description), clean(item.model), clean(item.serial), clean(item.hsn),
      Number(item.quantity), Math.round(Number(item.rate) * 100),
    ]),
  ])
}

export function amcTotals(items) {
  const amounts = items.map(({ rate, quantity }) => {
    if ((rate !== '' && !/^\d{1,9}(\.\d{1,2})?$/.test(rate)) || (quantity !== '' && !/^[1-9]\d{0,4}$/.test(quantity))) return NaN
    return Math.round(Number(rate) * 100) * Number(quantity)
  })
  const subtotal = amounts.reduce((a, b) => a + b, 0)
  if (!Number.isSafeInteger(subtotal * 9 + 50)) return null
  const tax = Math.floor((subtotal * 9 + 50) / 100)
  return { amounts, subtotal, tax, total: subtotal + 2 * tax }
}

export function period(start, expiry) {
  if (!start || !expiry || expiry < start) return ''
  const end = new Date(expiry)
  end.setUTCDate(end.getUTCDate() + 1)
  const first = new Date(start)
  const months =
    (end.getUTCFullYear() - first.getUTCFullYear()) * 12 + end.getUTCMonth() - first.getUTCMonth()
  const count = months % 12 ? months : months / 12
  if (months > 0 && first.getUTCDate() === end.getUTCDate())
    return count + (months % 12 ? ' Month' : ' Year') + (count === 1 ? '' : 's')
  const days = (end - first) / 86400000
  return days + (days === 1 ? ' Day' : ' Days')
}
