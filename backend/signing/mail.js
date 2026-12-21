import { check } from './validation.js'

const address = (value) =>
  typeof value === 'string' &&
  /^[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}$/.test(value) &&
  value.length <= 254
const html = (value) =>
  value.replace(
    /[&<>"']/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c],
  )

export function emailReady(env) {
  return Boolean(env.SMTP_HOST && env.SMTP_USER && env.SMTP_PASS && address(env.SMTP_FROM))
}

export function message({ ticket, report, expiresAt }, url, from) {
  check(address(ticket.email), 'Save a valid customer email address first.')
  const title = ticket.id.replace(/[\r\n]+/g, ' ')
  const intro = [
    'Hello ' + (ticket.contact || ticket.name || 'there') + ',',
    'Your iTech service report is ready for review.',
    'Ticket ID: ' + title,
    report.date && 'Service date: ' + report.date,
    'Please review the details and charges before signing.',
    'Please sign while the technician has this report open. This private link expires by ' +
      expiresAt.slice(0, 16) +
      ' UTC. Please do not forward it.',
  ].filter(Boolean)
  return {
    from,
    to: ticket.email,
    subject: 'iTech - Service Report Ready for Signature | ' + title,
    text: [...intro, 'Review and Sign: ' + url, 'Thank you,\niTech'].join('\n\n'),
    html:
      '<div style="max-width:560px;margin:auto;padding:20px;font:16px/1.5 Arial;color:#172f29">' +
      '<h2 style="color:#07563e">iTech Service Report</h2>' +
      intro.map((line) => '<p>' + html(line) + '</p>').join('') +
      '<a style="display:inline-block;background:#09664b;color:white;padding:12px 18px;border-radius:8px" href="' +
      html(url) +
      '">Review and Sign</a><p>Thank you,<br>iTech</p></div>',
  }
}

export async function sendEmail(env, target, url) {
  check(
    emailReady(env),
    'Email is unavailable. Configure SMTP or use another sharing method.',
    409,
  )
  const data = message(target, url, env.SMTP_FROM)
  const { default: nodemailer } = await import('nodemailer')
  const port = Number(env.SMTP_PORT || 587)
  const transport = nodemailer.createTransport({
    host: env.SMTP_HOST,
    port,
    secure: port === 465,
    requireTLS: true,
    auth: { user: env.SMTP_USER, pass: env.SMTP_PASS },
    connectionTimeout: 8000,
    greetingTimeout: 8000,
    socketTimeout: 12000,
    disableFileAccess: true,
    disableUrlAccess: true,
  })
  try {
    const result = await transport.sendMail(data)
    check(result.accepted?.length, 'SMTP did not accept the message.', 502)
  } catch {
    check(false, 'Could not send email. Check SMTP settings and try again.', 502)
  } finally {
    transport.close()
  }
}
