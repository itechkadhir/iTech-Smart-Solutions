import { letterhead, money, termsPage } from './reportDefinition.js'
import { serviceTerms } from './serviceTerms.js'
import { warrantyTerms, warrantyVersion } from './warrantyTerms.js'
import { ticketMark } from './signing/ticketMark.js'
import { currentTicketApproval } from './signing/ticketApproval.js'
import { callDate, coverageNote, ticketAmc } from './amcCoverage.js'

const day = new Intl.DateTimeFormat('en-GB')
const clock = new Intl.DateTimeFormat('en-US', { hour: '2-digit', minute: '2-digit' })
const currency = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR' })

function timestamp(value) {
  const instant = new Date(value)
  return day.format(instant) + ', ' + clock.format(instant)
}

function background(page, { width, height }) {
  const border = (inset, lineWidth) => ({
    type: 'rect', x: inset, y: inset, w: width - inset * 2, h: height - inset * 2,
    lineWidth, lineColor: 'black',
  })
  return [
    { canvas: [border(30, 2.25), border(33, 0.8)] },
    ...(page === 1 ? [{ image: 'logo', opacity: 0.09, width: 380,
      absolutePosition: { x: (width - 380) / 2, y: height / 2 - 58 } }] : []),
  ]
}

// Invoice and contract dates are calendar dates, not UTC timestamps.
function calendarDate(value) {
  return value?.slice(0, 10).split('-').reverse().join('/')
}

function requestRows(ticket, service) {
  if (service === 'Warranty') {
    return [
      ['Invoice Date', calendarDate(ticket.invoiceDate)],
      ['Invoice Number', ticket.invoiceNumber],
    ]
  }
  if (service === 'AMC') {
    const renewal = ticket.amcType === 'AMC Renewal'
    const amc = ticketAmc(ticket)
    const reference = ticket.signedAmcReference ?? { number: ticket.amcNumber, expiry: ticket.amcExpiry }
    return [
      ['AMC Type', ticket.amcType],
      [renewal ? 'Previous AMC Number' : 'AMC Number', renewal ? reference.number : amc?.number || reference.number],
      [renewal ? 'Previous Expiry Date' : 'Expiry Date', calendarDate(renewal ? reference.expiry : amc?.expiry || reference.expiry)],
      ...(amc ? [
        ['Renewal AMC Number', renewal ? amc.number : null],
        ['Start Date', calendarDate(amc.start)],
        ['Renewal Expiry Date', renewal ? calendarDate(amc.expiry) : null],
        ['AMC Coverage', coverageNote(amc, callDate(ticket.date))],
      ] : []),
    ]
  }
  return []
}

function ticketRows(ticket, type, service) {
  const company = ticket.type === 'Company'
  const requested = ticket.promisedAt && new Date(ticket.promisedAt)
  const onCall = service === 'On-Call Service'
  const hasProduct = ticket.product || ticket.brand || ticket.model
  const products = ticket.products?.length ? ticket.products : (onCall || hasProduct ? [ticket] : [])
  const amount = value => value == null || value === '' ? null : money(currency.format(value))
  return [
    [company ? 'Company Name' : 'Customer Name', ticket.name],
    ['Address', ticket.address],
    ['Contact Person', ticket.contact],
    ['Contact Number', ticket.mobile?.replace(/^(\d{5})(\d{5})$/, '$1 $2')],
    ['Email ID', ticket.email],
    ['GST Number', company ? ticket.gst : null],
    ['Department', ticket.department],
    ['Request Type', type],
    ['Service Type', service],
    ...requestRows(ticket, service),
    ...products.flatMap((product, index) => [
      [products.length > 1 ? 'Brand Name (' + (index + 1) + ')' : 'Brand Name', product.brand || '—'],
      ['Product', product.product || '—'],
      ['Model Number', product.model],
      ['Serial Number', onCall ? null : product.serials?.join(', ')],
      ['Product Specification', product.problem],
      ['Quantity', service === 'Warranty' && Number(product.quantity) === 1 ? null : product.quantity],
    ]),
    [service ? 'Problem Reported By Customer' : 'Customer Requirement', ticket.issue],
    ['Requested Date', requested && day.format(requested)],
    ['Requested Time', requested && clock.format(requested)],
    ['Approximate Service Charge', amount(ticket.approximateServiceCharge)],
    ['Advance Amount', amount(ticket.advanceAmount)],
    ['Customer Feedback', ticket.feedback],
  ].filter(([, value]) => value != null && value !== '')
}

function signedColumn(title, ink, customer = false) {
  const size = customer ? 129 : 108
  const signed = ink?.strokes?.length && ink.signedAt
  return {
    stack: [
      { text: title, bold: true, fontSize: 12 },
      ...(signed ? [
        { image: ticketMark(ink), width: size, margin: [customer ? 12 : 36, customer ? -9 : 1, 0, customer ? -9 : 2] },
        { text: ink.signer || ink.name, bold: true, wordBreak: 'break-all' },
        { text: 'Signed at: ' + timestamp(ink.signedAt), fontSize: 10 },
        ...(customer ? [{ text: ink.signer ? 'Ticket approved by email' : 'Original ticket acknowledgement', fontSize: 9.5 }] : []),
      ] : [{ text: ' ', marginTop: 45 }]),
    ],
  }
}

export function brandedTicket(ticket, logo, type, service, strokes, signedAt) {
  const approval = currentTicketApproval(ticket, strokes, signedAt)
  const approved = Boolean(approval)
  const rows = ticketRows(ticket, type, service)
  rows.push(['Customer approval', approved ? 'Approved' : 'Not approved'])
  const onCall = service === 'On-Call Service'
  // Engineer signatures saved before warranty terms were introduced used the general terms.
  const warranty = service === 'Warranty' &&
    (!ticket.engineerSignature || ticket.engineerSignature.warrantyVersion === warrantyVersion)
  const amc = ticketAmc(ticket)
  const padding = amc ? Math.max(0.25, Math.min(4.5, (310 / rows.length - 14) / 2)) : service
    ? Math.max(0.8, Math.min(onCall ? 2.4 : 4.5, (335 / rows.length - 14) / 2))
    : Math.min(11, 110 / rows.length)
  return {
    info: { title: 'Ticket ' + ticket.id },
    ...(amc && { amcVersion: amc.version }),
    pageSize: 'A4',
    pageMargins: [45, 43, 45, 49],
    defaultStyle: { font: 'Serif', fontSize: 10.5 },
    images: { logo },
    background,
    content: [
      { ...letterhead(), bold: true },
      { text: 'Ticket', bold: true, decoration: 'underline', alignment: 'center', fontSize: 14, margin: [0, 13, 0, 9] },
      { text: 'Ticket Number: ' + ticket.id, bold: true, alignment: 'right', wordBreak: 'break-all' },
      { text: 'Call Received: ' + timestamp(ticket.date), bold: true, alignment: 'right', marginBottom: service ? 13 : 22 },
      {
        fontSize: service ? 10.5 : 13.5,
        table: {
          widths: [180, 24, '*'],
          body: rows.map(([label, value]) => [
            { text: label, bold: type === 'Sales' }, ':',
            { text: value, wordBreak: /\S{22}/u.test(String(value)) ? 'break-all' : 'normal' },
          ]),
        },
        layout: {
          hLineWidth: () => 0, vLineWidth: () => 0,
          paddingLeft: () => 0, paddingRight: () => 4,
          paddingTop: () => padding, paddingBottom: () => padding,
        },
      },
      ...(service ? [{
        unbreakable: true,
        stack: [
          { columns: [
            onCall || approved ? signedColumn('Customer e-signature', approval, true) : { text: '' },
            signedColumn('Service Engineer Signature & Seal', ticket.engineerSignature),
          ], columnGap: 30, marginTop: 14 },
          { text: amc ? '(Refer to the AMC Terms and Conditions on the following page.)' :
              warranty ? '(Refer to the Warranty Terms and Conditions on the following page.)' :
              '(Refer to the Service Terms and Conditions on the reverse side.)',
            alignment: 'center', fontSize: 9, marginTop: 12 },
        ],
      }, ...(amc ? [] : [termsPage(warranty ? warrantyTerms : serviceTerms, warranty)])] : []),
    ],
  }
}
