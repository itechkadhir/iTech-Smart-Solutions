import { readFileSync } from 'node:fs'
import { borderedTerms } from '../termsPdf.js'
import { serviceLabel } from '../../shared/recordOptions.mjs'
import { check, digest } from './validation.js'
import { coverageNote } from '../../frontend/src/amcCoverage.js'

function amcReview(report) {
  const content = readFileSync(new URL('../amcTerms.pdf', import.meta.url))
  check(digest(content).toString('hex') === report.amc.version, 'AMC terms changed. Reopen the report.', 409)
  const text = [
    'AMC number: ' + (report.amc.number || 'Not recorded'),
    coverageNote(report.amc, report.date),
    'Please read the attached AMC Terms and Conditions. Your signature acknowledges the service performed and does not create or renew a contract.',
  ].join(' ')
  return { text, html: '<p>' + html(text) + '</p>',
    attachments: [{ filename: 'AMC-Terms-and-Conditions.pdf', content, contentType: 'application/pdf' }] }
}

function warrantyAttachment(content = readFileSync(new URL('../warrantyTerms.pdf', import.meta.url))) {
  return { filename: 'Warranty-Terms-and-Conditions.pdf', content, contentType: 'application/pdf' }
}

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

const chargeTitle = 'Minimum service charge'
const chargeNotice = 'A minimum charge applies to every service visit. The amount varies by product. We will confirm the final charge after inspection.'
const chargeText = chargeTitle + '\n' + chargeNotice
const chargeCard = `<table role="presentation" width="100%" cellspacing="0" cellpadding="0"
  style="margin:16px 0;border:2px solid #07563e;border-radius:9px;background:#e3f5ed;color:#172f29;font:14px/1.5 Arial,sans-serif">
  <tr>
    <td valign="top" width="36" style="padding:16px 0 16px 12px">
      <span style="display:block;border-radius:7px;background:#ccebdc;color:#07563e;text-align:center;font-size:21px;font-weight:bold">₹</span>
    </td>
    <td style="padding:14px 12px"><strong style="font-size:17px">${chargeTitle}</strong><br>${chargeNotice}</td>
  </tr></table>`

function onCallReport(ticket, report) {
  if (serviceLabel(report?.serviceType) !== 'On-Call Service') return null
  const rows = [['Ticket Number', ticket.id], ['Service type', 'On-Call Service'], ['Product', report.product]]
    .filter(([, value]) => value)
  return {
    text: rows.map(([label, value]) => label + ': ' + value).join('\n') + '\n\n' + chargeText,
    html: `<table role="presentation" width="100%" cellspacing="0" cellpadding="0"
      style="border:1px solid #598b7c;border-radius:8px;table-layout:fixed;font:14px/1.5 Arial,sans-serif">
      ${rows.map(([label, value], i) => {
        const style = 'padding:9px 10px;overflow-wrap:anywhere;word-break:break-word;' + (i ? 'border-top:1px solid #cedbd5' : '')
        return `<tr><td width="40%" style="${style}">${label}</td><td style="${style}"><strong>${html(value)}</strong></td></tr>`
      }).join('')}</table>${chargeCard}`,
  }
}

function reportCard(title, body) {
  return `<div style="max-width:530px;margin:auto;background:white;border:1px solid #07563e;border-radius:10px;color:#172f29;font:14px/1.5 Arial,sans-serif;overflow-wrap:anywhere">
    <div style="padding:13px 18px;border-radius:9px 9px 0 0;background:#083e32;color:white;font-weight:bold;font-size:19px">&#9993;&nbsp; Customer email</div>
    <div style="padding:18px">
      <div style="padding-bottom:13px;border-bottom:1px solid #cedbd5"><strong style="font-size:20px;color:#07563e">iTech</strong>
        <span style="margin-left:10px;border-left:1px solid #598b7c;padding-left:10px">iTech Smart Solutions India (P) Ltd.</span></div>
      <h1 style="font-size:19px;line-height:1.3">${title}</h1>
      ${body}
      <p>Regards,<br>iTech Smart Solutions India (P) Ltd.</p>
    </div></div>`
}

function agreementMessage({ recipient, name, contact, ticketId, requestType }, expiresAt, url, from) {
  const greeting = 'Hello ' + (contact || name || 'there').replace(/[\r\n]+/g, ' ') + ','
  const number = ticketId?.replace(/[\r\n]+/g, ' ')
  const intro = number
    ? 'Your ticket ' + number + ' has been created. Please review the details and sign to approve the ticket.'
    : 'Thank you for contacting iTech. Please review your service request. Signing is optional for ticket creation.'
  const showCharge = !number || serviceLabel(requestType) === 'On-Call Service'
  const correction = 'Need a change? Choose “Request Correction” on the review page before signing.'
  const local = /^https?:\/\/(192\.168\.|10\.|172\.(1[6-9]|2\d|3[01])\.)/.test(url)
  const network = local ? 'Connect to the same Wi-Fi as your technician before opening this link.' : ''
  const expiry = number ? 'This link expires at ' + expiresAt.slice(0, 16) + ' UTC.' :
    'This link expires when your technician closes the request or at ' +
    expiresAt.slice(0, 16) + ' UTC, whichever comes first.'
  const privacy = 'This link is personal. Please do not forward it.'
  const link = html(url)
  return {
    from,
    to: agreementRecipient(recipient),
    subject: number ? 'iTech Smart Solutions | Ticket created – ' + number : 'iTech Smart Solutions | Review your service request',
    text: [
      greeting, intro, showCharge && chargeText, network, 'Review and sign', url, correction, expiry, privacy,
      'Thank you,\niTech Smart Solutions',
    ].filter(Boolean).join('\n\n'),
    html: `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>${number ? 'Review your ticket' : 'Review your service request'}</title>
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
          <h1 style="margin:0 0 20px;font-size:24px;line-height:1.25;color:#083e32">${number ? 'Review your ticket' : 'Review your service request'}</h1>
          <p style="margin:0 0 8px;overflow-wrap:anywhere"><strong>${html(greeting)}</strong></p>
          <p style="margin:0 0 18px">${html(intro)}</p>
          ${showCharge ? chargeCard : ''}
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

function notificationMessage({ recipient, name, contact }, from, report = false, details) {
  const paragraphs = [
    'Hello ' + (contact || name || 'there') + ',',
    report ? 'Your iTech service report is ready for review.'
      : 'Thank you for contacting iTech Smart Solutions. We received your on-call service request.',
    report ? 'Please review the service details and charges with our technician and sign on their device. You can also rate the service.'
      : 'Please review the request with our technician. You can sign on their device if you wish. You do not need to reply to this email.',
    'If you did not request this service, please contact iTech Smart Solutions.',
  ]
  const notice = report ? details : { text: chargeText, html: chargeCard }
  const body = paragraphs.map((line, i) => '<p>' + html(line) + '</p>' + (i === 1 && notice ? notice.html : '')).join('')
  if (notice) paragraphs.splice(2, 0, notice.text)
  return {
    from,
    to: agreementRecipient(recipient),
    subject: report ? 'iTech Smart Solutions | Service report ready for review' : 'iTech Smart Solutions | Service request received',
    text: paragraphs.join('\n\n'),
    html: details ? reportCard('Your service report is ready for review', body) :
      '<div style="max-width:560px;margin:auto;font:16px/1.55 Arial,sans-serif;color:#172f29">' +
      '<h2 style="color:#07563e">iTech Smart Solutions</h2>' +
      body + '</div>',
  }
}

export function message({ ticket, report, expiresAt, agreement, notification, reportNotification, persistent }, url, from) {
  if (reportNotification) {
    const { email, name, contact } = reportNotification
    const amc = report?.amc && amcReview(report)
    const data = notificationMessage({ recipient: email, name, contact }, from, true, amc || onCallReport(reportNotification, report))
    if (amc) data.attachments = amc.attachments
    if (report?.warrantyVersion) data.attachments = [warrantyAttachment()]
    return data
  }
  if (notification) return notificationMessage(notification, from)
  if (agreement) return agreementMessage(agreement, expiresAt, url, from)
  check(address(ticket.email), 'Save a valid customer email address first.')
  const title = ticket.id.replace(/[\r\n]+/g, ' ')
  const signingTime = persistent
    ? 'You can sign this report until '
    : 'Please sign while the technician has this report open. The link expires by '
  const details = onCallReport(ticket, report)
  if (details) {
    const greeting = 'Dear ' + (ticket.contact || ticket.name || 'customer') + ','
    const intro = 'Your service report is ready. Please review the details and charges before signing.'
    const expiry = signingTime +
      expiresAt.slice(0, 16) + ' UTC. You can also rate the service from 1 to 5 stars.'
    const privacy = 'This link is private. Please do not forward it.'
    return {
      from, to: ticket.email, subject: 'iTech - Service Report Ready for Signature | ' + title,
      text: [greeting, intro, details.text, report.date && 'Service date: ' + report.date, 'Review and Sign: ' + url,
        privacy, expiry, 'Regards,\niTech Smart Solutions India (P) Ltd.'].filter(Boolean).join('\n\n'),
      html: reportCard('Review and sign your service report', `
        <p>${html(greeting)}</p><p>${intro}</p>${details.html}
        <a style="display:block;text-align:center;background:#07563e;color:white;padding:12px;border-radius:8px;font-size:16px;font-weight:bold;text-decoration:none"
          href="${html(url)}">&#9998;&nbsp; Review and Sign</a>
        <p>${privacy}</p>
        <p style="color:#576d66;font-size:13px">${report.date ? 'Service date: ' + html(report.date) + '<br>' : ''}${html(expiry)}</p>`),
    }
  }
  const amc = report.amc && amcReview(report)
  const intro = [
    'Hello ' + (ticket.contact || ticket.name || 'there') + ',',
    'Your iTech service report is ready for review.',
    amc?.text,
    'Ticket Number: ' + title,
    report.date && 'Service date: ' + report.date,
    report.warrantyVersion && 'Please read the attached Warranty Terms & Conditions.',
    'Please review the details and charges before signing. You can also rate the service from 1 to 5 stars.',
    signingTime +
      expiresAt.slice(0, 16) +
      ' UTC. Please do not forward it.',
  ].filter(Boolean)
  return {
    from,
    to: ticket.email,
    ...(report.warrantyVersion && { attachments: [warrantyAttachment()] }),
    ...(amc && { attachments: amc.attachments }),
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
  // Apply the display border after the original attachment's version check.
  if (data.attachments?.length) {
    const file = target.report?.amc ? '../amcTerms.pdf' : '../warrantyTerms.pdf'
    const attachment = data.attachments[0]
    attachment.content = await borderedTerms(new URL(file, import.meta.url), attachment.content)
  }
  await deliver(env, data)
}

export function receiptAttachment(number) {
  return {
    subject: 'Signed Product Receipt – ' + number,
    filename: 'Product-Receipt-' + number.replaceAll('/', '-') + '.pdf',
  }
}

export function receiptMessage(receipt) {
  const exception = receipt.amcException
  return 'Your signed product receipt for ticket ' + receipt.ticketId +
    ' is attached, including the ' + (receipt.warrantyVersion ? 'warranty' : 'service') +
    ' terms. Please keep it for product collection.' +
    (exception ? '\n\n' + [exception.reference, exception.note, exception.terms].join('\n') : '') +
    '\n\niTech Smart Solutions India (P) Ltd.'
}

export async function sendReceipt(receipt, content) {
  const settings = agreementSettings(process.env)
  check(emailReady(settings), 'Receipt email is unavailable. Check the local email settings.', 409)
  const to = agreementRecipient(receipt.customer.email)
  const {subject,filename} = receiptAttachment(receipt.number)
  await deliver(settings, {
    from: settings.SMTP_FROM,
    to,
    subject,
    text: receiptMessage(receipt),
    attachments: [{ filename, content, contentType: 'application/pdf' }],
  })
}

export async function sendWarrantyRequest(receipt, url, expiresAt, content, transport = deliver) {
  const settings = agreementSettings(process.env)
  check(emailReady(settings), 'Check the local email settings or use Sign on Device.', 409)
  const lines = [
    'Hello ' + receipt.customer.contact + ',',
    'Please review your Product Receipt Note ' + receipt.number + ' for ticket ' + receipt.ticketId +
      ' and sign the attached Warranty Terms & Conditions using the link below.',
    'Please back up your data before service. Your device may be erased, formatted or reset.',
    'This private link expires at ' + new Date(expiresAt).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' }) +
      ' IST. Please do not forward it. Contact us if any details need correction.',
  ]
  await transport(settings, {
    from: settings.SMTP_FROM, to: agreementRecipient(receipt.customer.email),
    subject: 'iTech | Review and sign warranty terms – ' + receipt.number,
    text: [...lines, 'Review and Sign: ' + url, 'iTech Smart Solutions India (P) Ltd.'].join('\n\n'),
    html: '<div style="max-width:560px;margin:auto;font:16px/1.55 Arial;color:#172f29">' +
      '<h2 style="color:#07563e">iTech · Warranty Terms &amp; Conditions</h2>' +
      lines.map(line => '<p>' + html(line) + '</p>').join('') +
      '<a style="display:inline-block;background:#09664b;color:white;padding:12px 18px;border-radius:8px" href="' +
      html(url) + '">Review and Sign</a><p>iTech Smart Solutions India (P) Ltd.</p></div>',
    attachments: [warrantyAttachment(await borderedTerms(new URL('../warrantyTerms.pdf', import.meta.url), content))],
  })
}

export async function sendDocument({ to, cc, subject, text, filename, content }, transport = deliver, label) {
  const settings = agreementSettings(process.env)
  check(emailReady(settings), label + ' email is unavailable. Check the email settings.', 409)
  const result = await transport(settings, {
    from: settings.SMTP_FROM, to, ...(cc && { cc }), subject, text,
    attachments: [{ filename, content, contentType: 'application/pdf' }],
  })
  const accepted = email => result.accepted.some(value => value.toLowerCase() === email.toLowerCase())
  check(accepted(to), 'The mail server rejected the customer address. Check any CC recipient before retrying.', 502)
  return { ccRejected: Boolean(cc && !accepted(cc)) }
}

async function deliver(env, data) {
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
    return result
  } catch {
    check(false, 'Could not send email. Check SMTP settings and try again.', 502)
  } finally {
    transport.close()
  }
}
