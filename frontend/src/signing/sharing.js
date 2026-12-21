import { parsePhoneNumberFromString } from 'libphonenumber-js'

function phoneNumber(value) {
  if (!/^\+?[\d() .-]+$/.test(value)) return ''
  const clean = value.replace(/[() .-]/g, '').replace(/^00/, '+')
  const number = parsePhoneNumberFromString(clean, { defaultCountry: 'IN', extract: false })
  return number?.isValid() ? number.number : ''
}

export function sharing(link, ios) {
  const { ticket, origin, token, expiresAt, date } = link
  const url = origin + '/sign/#' + token
  const phone = phoneNumber(ticket.mobile.trim())
  const sms =
    'iTech: Your service report ' +
    ticket.id +
    ' is ready. Please review and sign here: ' +
    url
  const whatsapp = [
    'Hello ' + (ticket.contact || ticket.name || 'there') + ',',
    'Your iTech service report is ready for review.',
    'Ticket ID: ' + ticket.id + (date ? '\nService date: ' + date : ''),
    'Please review your service report and provide your electronic signature using the secure link below.',
    url,
    'Please sign while the technician has this report open. This link expires by ' +
      expiresAt.slice(0, 16) +
      ' UTC.',
    'Thank you,\niTech',
  ].join('\n\n')
  return {
    url,
    sms,
    phone,
    whatsappUrl:
      phone && 'https://wa.me/' + phone.slice(1) + '?text=' + encodeURIComponent(whatsapp),
    smsUrl: phone && 'sms:' + phone + (ios ? '&' : '?') + 'body=' + encodeURIComponent(sms),
  }
}
