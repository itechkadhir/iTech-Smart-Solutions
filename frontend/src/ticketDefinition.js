import { requestLabel, serviceLabel, requestDetailFields } from '../../shared/recordOptions.mjs'
import { money, signatureDrawing } from './reportDefinition.js'
import { brandedTicket } from './brandedTicket.js'

const green = '#095522'
const mint = '#def8df'
// PDF strokes are centered on the path. Leave 10 mm clear outside the outer stroke.
const borderInset = Math.ceil(72 / 2.54 + 2.7 / 2)
const contentInset = borderInset + 17
const day = new Intl.DateTimeFormat('en-GB', { day: '2-digit', month: 'short', year: 'numeric' })
const clock = new Intl.DateTimeFormat('en-US', { hour: '2-digit', minute: '2-digit', hour12: true })
const zone = new Intl.DateTimeFormat('en-US', { timeZoneName: 'longOffset' })

function timestamp(date) {
  return day.format(date) + ', ' + clock.format(date)
}

function background(page, { width, height }) {
  const frame = (inset, lineWidth) => ({
    type: 'rect', x: inset, y: inset, w: width - 2 * inset, h: height - 2 * inset,
    lineColor: green, lineWidth,
  })
  return [
    { canvas: [frame(borderInset, 2.7), frame(borderInset + 5, 0.8)] },
    { image: 'logo', width: 250, opacity: 0.13, absolutePosition: { x: (width - 250) / 2, y: height / 2 - 70 } },
  ]
}

function header(ticket) {
  return {
    columns: [
      {
        width: 263,
        fontSize: 10.8,
        stack: [
          { image: 'logo', width: 174, marginBottom: 5 },
          { text: 'iTech Smart Solutions India (P) Ltd.,', bold: true, fontSize: 13.8 },
          'Keelkattalai, Chennai 600117',
          'support@itechsmartsolutions.com  |  8072806219',
        ],
      },
      {
        alignment: 'right',
        stack: [
          { text: 'TICKET', fontSize: 44, lineHeight: 1.1732, bold: true, color: green },
          { text: 'Ticket Number ' + ticket.id, fontSize: ticket.id.length > 10 ? 13 : 22, bold: true, wordBreak: 'break-all' },
          { text: 'Call Received: ' + timestamp(ticket.date), fontSize: 11.5, marginTop: 3 },
        ],
      },
    ],
  }
}

function details(rows, gap) {
  const body = rows.filter(([, value]) => value != null && value !== '').map(([label, value]) => [
    { text: label, bold: true },
    { text: value, wordBreak: /\S{25}/u.test(value) ? 'break-all' : 'normal' },
  ])
  if (!body.length) return []
  return {
    margin: [2, gap, 2, 0],
    table: { widths: [145, '*'], body },
    layout: {
      hLineWidth: () => 0, vLineWidth: () => 0,
      paddingTop: () => 4.3, paddingBottom: () => 4.3,
      paddingLeft: () => 0, paddingRight: () => 9,
    },
  }
}

const grid = {
  hLineColor: () => green, vLineColor: () => green,
  hLineWidth: () => 0.8, vLineWidth: () => 0.8,
  paddingTop: () => 6, paddingBottom: () => 6,
  paddingLeft: () => 7, paddingRight: () => 7,
}

function heading(text) {
  return { text, bold: true, fillColor: mint }
}

function productsTable(ticket, type, service) {
  const lines = ticket.products?.length ? ticket.products : [ticket]
  const serials = service !== 'On-Call Service' && lines.some(line => line.serials?.length)
  const columns = [
    ['Product Name', serials ? '18%' : '22%', line => line.product],
    ['Brand', '14%', line => line.brand],
    ['Model Number', serials ? '17%' : '22%', line => line.model],
    ['Qty', serials ? '8%' : '10%', line => line.quantity],
    ...(serials ? [['Serial Number', '19%', line => line.serials?.join(', ')]] : []),
    [type === 'Sales' ? 'Product Specification' : 'Product-specific Problem', serials ? '24%' : '32%', line => line.problem],
  ]
  const rows = lines.map(line => columns.map(([, , get]) => String(get(line) ?? '')))
  if (!rows.some(row => row.some(Boolean))) return []
  return {
    marginTop: 20,
    fontSize: serials ? 9.5 : 11,
    layout: grid,
    table: {
      widths: columns.map(([, width]) => width),
      headerRows: 1,
      // Keep ordinary products together while allowing long notes to span pages.
      dontBreakRows: rows.every(row => row.every(text => text.length <= 120 && !text.includes('\n'))),
      body: [
        columns.map(([label]) => ({ ...heading(label), alignment: 'center' })),
        ...rows.map(row => row.map((text, index) => ({
          text,
          alignment: index === 3 ? 'center' : 'left',
          wordBreak: text.includes(' ') && !/\S{13}/u.test(text) ? 'normal' : 'break-all',
        }))),
      ],
    },
  }
}

function pairRow(label, value, secondLabel, secondValue, gap) {
  return {
    marginTop: gap,
    fontSize: 11.4,
    layout: grid,
    table: {
      widths: ['31%', '21.5%', '25.5%', '22%'],
      body: [[
        { ...heading(label), fontSize: label.length > 20 ? 9.5 : 11.4 },
        { text: value },
        heading(secondLabel),
        { text: secondValue },
      ]],
    },
  }
}

function acknowledgement(signature, signedAt) {
  if (!signature?.length || !signedAt) return []
  const date = new Date(signedAt)
  const offset = zone.formatToParts(date).find(part => part.type === 'timeZoneName').value
  return {
    unbreakable: true,
    stack: [{
      margin: [3, 35, 0, 0],
      columnGap: 22,
      columns: [
        { stack: [
          { text: 'Customer e-signature', bold: true },
          { ...signatureDrawing(signature), margin: [38, 9, 0, 0] },
        ] },
        { stack: [
          { text: 'Signed at', bold: true },
          { text: timestamp(date) + ' (' + offset + ')', marginTop: 9, fontSize: 12.4 },
        ] },
      ],
    }],
  }
}

export function ticketDefinition(ticket, amounts, logo, signature, signedAt) {
  const type = requestLabel(ticket.requestType)
  const service = type === 'Service' ? serviceLabel(ticket.requestType) : null
  if (service || type === 'Sales' || type === 'Project') {
    return brandedTicket(ticket, logo, type, service, signature, signedAt)
  }
  const requested = ticket.promisedAt && new Date(ticket.promisedAt)
  const company = ticket.type === 'Company'
  return {
    info: { title: 'Ticket ' + ticket.id },
    pageSize: 'A4',
    pageMargins: [contentInset, contentInset, contentInset, contentInset + 40],
    images: { logo },
    background,
    defaultStyle: { font: 'Serif', fontSize: 13 },
    content: [
      header(ticket),
      details([
        [company ? 'Company name' : 'Customer name', ticket.name],
        ['Address', ticket.address],
        ['Contact person', ticket.contact],
        ['Mobile', ticket.mobile?.replace(/^(\d{5})(\d{5})$/, '$1 $2')],
        ['Email', ticket.email],
        ['GST number', company ? ticket.gst : null],
      ], 25),
      details([
        ['Department', ticket.department],
        ['Request type', type],
        ['Service type', service],
        ...requestDetailFields.map(([key, label]) => [label, ticket[key]]),
        [type === 'Sales' || type === 'Project' ? 'Customer Requirement' : 'Problem reported', ticket.issue],
      ], 20),
      productsTable(ticket, type, service),
      requested ? pairRow('Requested date', day.format(requested), 'Requested time', clock.format(requested), 26) : [],
      amounts.approximateServiceCharge || amounts.advanceAmount
        ? pairRow('Approximate service charge', money(amounts.approximateServiceCharge),
            'Advance amount', money(amounts.advanceAmount), requested ? 10 : 30)
        : [],
      details([['Customer feedback', ticket.feedback]], 16),
      ticket.originalAcknowledgement ? [] : acknowledgement(signature, signedAt),
    ],
  }
}
