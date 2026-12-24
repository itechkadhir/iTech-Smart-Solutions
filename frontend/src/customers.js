export function customerGst(customer) {
  return customer.type === 'Individual' ? '' : customer.gst
}

export function phoneDigits(value) {
  return (value ?? '').replace(/\D/g, '')
}

export function matchesMobile(number, digits) {
  if (!digits) return false
  const stored = phoneDigits(number)
  if (stored.includes(digits)) return true

  // Match a complete Indian number with or without the country or trunk prefix.
  const fullNumber = /^(?:0|91|0091)?\d{10}$/
  return (
    fullNumber.test(digits) &&
    fullNumber.test(stored) &&
    digits.slice(-10) === stored.slice(-10)
  )
}

export function findCustomersByMobile(customers, digits, name = '') {
  return customers.filter(
    (customer) =>
      matchesMobile(customer.mobile, digits) &&
      customer.name.toLowerCase().includes(name),
  )
}

export function findCustomers(customers, query) {
  if (!query.trim()) return customers
  return customers.filter(customerMatcher(query))
}

// Ticket summaries carry only a subset of the saved customer's fields.
export function customerMatcher(query) {
  const text = query.trim().toLowerCase()
  const digits = /^[+()\d\s.-]+$/.test(text) ? phoneDigits(text) : ''
  return (row) => {
    const fields = [
      row.name,
      row.customer,
      row.contact,
      row.email,
      row.mobile,
      row.whatsapp,
      row.address,
      row.gst,
    ]
    if (fields.some((value) => value?.toLowerCase().includes(text)))
      return true
    return (
      Boolean(digits) &&
      [row.mobile, row.whatsapp].some((phone) =>
        matchesMobile(phone, digits),
      )
    )
  }
}
