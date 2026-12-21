export function validRecipient(email) {
  return Boolean(email && /^[a-zA-Z0-9._+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}$/.test(email))
}

export function emailDraft(ticket, date, link) {
  const email = ticket.email?.trim()
  if (!validRecipient(email)) return ''

  const id = ticket.id.replace(/[\r\n]+/g, ' ')
  const sign = link && !link.preview && link.origin.startsWith('https://')
  const subject = sign
    ? 'iTech - Service Report Ready for Signature | ' + id
    : 'iTech - Service Report | ' + id
  const body = [
    'Hello ' + (ticket.contact || ticket.name || 'there') + ',',
    'Your iTech service report is ready for review.',
    'Ticket ID: ' + id,
    date && 'Service date: ' + date,
    sign && 'Review and sign: ' + link.origin + '/sign/#' + link.token,
    sign && 'Please sign while the technician has this report open. The link expires by ' +
      link.expiresAt.slice(0, 16) + ' UTC.',
    'Thank you,\r\niTech',
  ].filter(Boolean).join('\r\n\r\n')

  return 'mailto:' + email + '?subject=' + encodeURIComponent(subject) +
    '&body=' + encodeURIComponent(body)
}
