// Both ticket edits and history reads must group older, unlinked jobs identically.
export function customerKey(ticket) {
  const id = ticket.customer?.trim()
  if (id) return 'id:' + id
  if (ticket.historyKey) return ticket.historyKey

  const name = ticket.name.trim().toLowerCase()
  const email = ticket.email?.trim().toLowerCase()
  const mobile = ticket.mobile?.replace(/\D/g, '')
  if (email) return JSON.stringify([name, 'email', email])
  if (mobile) return JSON.stringify([name, 'mobile', mobile])
  return 'job:' + ticket.id
}
