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

// Reports only share this sender when explicitly enabled.
export function agreementSettings(env) {
  return {
    SMTP_HOST: env.AGREEMENT_SMTP_HOST,
    SMTP_PORT: env.AGREEMENT_SMTP_PORT,
    SMTP_USER: env.AGREEMENT_SMTP_USER,
    SMTP_PASS: env.AGREEMENT_SMTP_PASS,
    SMTP_FROM: env.AGREEMENT_SMTP_USER,
  }
}

export function agreementRecipient(value) {
  const email = typeof value === 'string' ? value.trim() : ''
  check(address(email), 'Enter a valid customer or alternate email address.')
  return email
}

function agreementMessage({ recipient, name, contact, existing }, expiresAt, url, from) {
  const greeting = 'Hello ' + (contact || name || 'there').replace(/[\r\n]+/g, ' ') + ','
  const intro = existing
    ? 'Please review your saved service ticket and sign to confirm your approval.'
    : 'Thank you for contacting iTech. Please review your request and sign so we can create your service ticket.'
  const correction = 'Need a change? Choose “Request Correction” on the review page before signing.'
  const local = /^https?:\/\/(192\.168\.|10\.|172\.(1[6-9]|2\d|3[01])\.)/.test(url)
  const network = local ? 'Connect to the same Wi-Fi as your technician before opening this link.' : ''
  const deadline = expiresAt.slice(0, 16) + ' UTC'
  const expiry = existing
    ? 'Please sign by ' + deadline + '. If the ticket changes or the link expires, ask iTech for a new link.'
    : 'This link expires when your technician closes the request or at ' + deadline + ', whichever comes first.'
  const privacy = 'This link is personal. Please do not forward it.'
  const link = html(url)
  return {
    from,
    to: agreementRecipient(recipient),
    subject: 'iTech Smart Solutions | Review your service request',
    text: [
      greeting, intro, network, 'Review and sign', url, correction, expiry, privacy,
      'Thank you,\niTech Smart Solutions',
    ].filter(Boolean).join('\n\n'),
    html: `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>Review your service request</title>
</head>
<body style="margin:0;background:#f4f8f6;color:#172f29;font:16px/1.55 Arial,sans-serif">
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background:#f4f8f6">
    <tr><td align="center" style="padding:24px 12px">
      <table role="presentation" width="100%" cellspacing="0" cellpadding="0"
        style="max-width:560px;background:#ffffff;border:1px solid #dbe7e1;border-radius:16px;text-align:left">
        <tr><td bgcolor="#083e32" style="padding:20px 24px;border-radius:15px 15px 0 0;color:#ffffff">
          <strong style="font-size:22px;letter-spacing:-0.5px">iTech</strong>
          <span style="font-size:16px;color:#cef4df">&nbsp;Smart Solutions</span>
        </td></tr>
        <tr><td style="padding:26px 24px 22px">
          <h1 style="margin:0 0 20px;font-size:24px;line-height:1.25;color:#083e32">Review your service request</h1>
          <p style="margin:0 0 8px;overflow-wrap:anywhere"><strong>${html(greeting)}</strong></p>
          <p style="margin:0 0 18px">${intro}</p>
          ${network ? `<p style="margin:0 0 18px;padding:12px 14px;background:#e2f5ed;color:#083e32;border-radius:8px;font-size:15px">${network}</p>` : ''}
          <table role="presentation" cellspacing="0" cellpadding="0">
            <tr><td bgcolor="#09664b" style="border-radius:8px">
              <a href="${link}" target="_blank" rel="noopener noreferrer"
                style="display:inline-block;padding:13px 24px;border-radius:8px;background:#09664b;color:#ffffff;font-size:16px;font-weight:bold;text-decoration:none">Review and Sign</a>
            </td></tr>
          </table>
          <p style="margin:18px 0 0;font-size:15px">${correction}</p>
        </td></tr>
        <tr><td style="padding:20px 24px;border-top:1px solid #dbe7e1;font-size:14px;color:#415d54">
          <p style="margin:0 0 8px">If the button doesn’t work, copy the full link into Chrome or Safari.</p>
          <a href="${link}" target="_blank" rel="noopener noreferrer"
            style="display:block;word-break:break-all;overflow-wrap:anywhere;color:#09664b;text-decoration:underline">${link}</a>
          <p style="margin:14px 0 0">${html(expiry)} ${privacy}</p>
        </td></tr>
      </table>
    </td></tr>
  </table>
</body>
</html>`,
  }
}

export function message({ ticket, report, expiresAt, agreement }, url, from) {
  if (agreement) return agreementMessage(agreement, expiresAt, url, from)
  check(address(ticket.email), 'Save a valid customer email address first.')
  const title = ticket.id.replace(/[\r\n]+/g, ' ')
  const intro = [
    'Hello ' + (ticket.contact || ticket.name || 'there') + ',',
    'Your iTech service report is ready for review.',
    'Ticket ID: ' + title,
    report.date && 'Service date: ' + report.date,
    'Please review the details and charges before signing. You can also rate the service from 1 to 5 stars.',
    'This private link expires by ' +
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
    if (!result.accepted?.length) throw Object.assign(Error(), { rejected: true })
  } catch (error) {
    // A connection loss after sending DATA cannot prove whether SMTP accepted it.
    const rejected = error.rejected === true || error.responseCode >= 400 ||
      ['EAUTH', 'EENVELOPE', 'EDNS', 'ECONNECTION', 'ETLS'].includes(error.code)
    throw Object.assign(Error('SMTP attempt failed'), { rejected })
  } finally {
    transport.close()
  }
}
