import { productHeader, quotationColors } from '../frontend/src/quotationDefinition.js'
import { productDescription } from '../shared/recordOptions.mjs'
import { wrapIdentifiers } from '../frontend/src/reportDefinition.js'
import { companySeal, signaturePaths } from '../frontend/src/documentMarks.js'
import { amountInWords } from '../frontend/src/reportAmounts.js'
import { renderReceipt } from './signing/pdf.js'
import { appendTerms } from './receiptPdf.js'

export const termsFile = (sale) =>
  new URL(sale ? './newProductTerms.pdf' : './afterServiceTerms.pdf', import.meta.url)
const money = new Intl.NumberFormat('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
// Preserve every paisa even for totals near the safe integer limit.
const fromPaise = (paise) => money.format(paise + 'e-2')
const rupee = { text: '₹', font: 'Currency', bold: true }
const phone = n => n?.replace(/^(\d{5})(\d{5})$/, '$1 $2')
const signedDate = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Asia/Kolkata', day: '2-digit', month: 'short', year: 'numeric',
})
const signedTime = new Intl.DateTimeFormat('en-US', {
  timeZone: 'Asia/Kolkata', hour: '2-digit', minute: '2-digit',
})
const blue = productHeader.fillColor
const { bandFill } = quotationColors
const grid = {
  hLineWidth: () => 0.8, vLineWidth: () => 0.8,
  hLineColor: () => blue, vLineColor: () => blue,
  paddingLeft: () => 5, paddingRight: () => 5,
  paddingTop: () => 4, paddingBottom: () => 4,
}

function frame(page, { width, height }) {
  return { canvas: [{ type: 'rect', x: 30, y: 30, w: width - 60, h: height - 60,
    lineWidth: 1.8, lineColor: blue }] }
}

function pairs(rows, width) {
  return {
    table: {
      widths: [width, 9, '*'],
      body: rows.map(([label, value]) => [
        { text: label, bold: true }, ':', { text: wrapIdentifiers(value || '—', /(\S{16,}|[^\s/-]{10,})/u) },
      ]),
    },
    layout: {
      hLineWidth: () => 0, vLineWidth: () => 0,
      paddingLeft: () => 0, paddingRight: () => 0,
      paddingTop: () => 1, paddingBottom: () => 1,
    },
  }
}

function header(d) {
  const date = d.date?.split('-').reverse().join('/')
  const time = d.time?.replace(/^(\d{2}):(\d{2})$/, (_, hour, minutes) =>
    String(Number(hour) % 12 || 12).padStart(2, '0') + ':' + minutes + (Number(hour) < 12 ? ' AM' : ' PM'))
  const rows = [
    ['Delivery Challan No.', d.number],
    ['Delivery Date', [date, time].filter(Boolean).join('   ')],
    ['E-Way Bill Number', d.eway],
    ['Mode of Transport', d.transport],
    ['Vehicle Number', d.vehicle],
    ['Ticket Number', d.ticketId],
    ...(d.sale
      ? [['Quotation Number', d.quotation], ['Buyer’s Order Number', d.order]]
      : [['Product Receipt No.', d.receipt], ['Service Type', d.service]]),
    ...(d.project ? [['Project', d.project], ['Delivery Type', d.deliveryType]] : []),
  ]
  return [
    { text: 'DELIVERY CHALLAN', alignment: 'center', bold: true, fontSize: 26, marginBottom: 8 },
    {
      columns: [
        { ...pairs(rows, 122), fontSize: 11.3 },
        { image: 'logo', width: 171, marginTop: 24 },
      ],
      columnGap: 10, margin: [8, 0, 8, 12],
    },
  ]
}

// Use a shared row for each pair of panels so both borders end at the same height.
function panels(left, right) {
  return {
    layout: {
      ...grid,
      paddingLeft: i => i === 1 ? 0 : 8,
      paddingRight: i => i === 1 ? 0 : 8,
    },
    table: {
      widths: ['*', 6, '*'],
      body: left.map((cell, i) => [cell, { text: '', border: [false, false, false, false] }, right[i]]),
    },
  }
}

function parties(d) {
  const heading = text => ({ text, bold: true, characterSpacing: 1.2, fontSize: 11.5, fillColor: bandFill })
  return panels([
    heading('CONSIGNOR (SENDER)'),
    { stack: [
      { text: 'iTech Smart Solutions India (P) Ltd.', bold: true, fontSize: 11.5 },
      '#3, 1st Street, Yashoda Nagar,',
      'Keelkattalai, Chennai – 600117, Tamil Nadu',
      pairs([['Contact', '8072806219 / 9841330858'], ['Email', 'support@itechsmartsolutions.com'],
        ['GSTIN', '33AADCI7846L1Z7'], ['CIN', 'U72900TN2015PTC099158']], 46),
    ] },
  ], [
    heading('CONSIGNEE (RECEIVER)'),
    { stack: [
      { text: wrapIdentifiers(d.customer.name), bold: true, fontSize: 11.5 },
      { text: wrapIdentifiers(d.address || '—') },
      pairs([['Contact', phone(d.receiverPhone) || phone(d.customer.mobile)],
        ['Email', d.customer.email], ['GSTIN', d.gst]], 46),
    ] },
  ])
}

function products(d, extra) {
  const numeric = width => ({ width, elasticWidth: true })
  const centered = text => ({ text: text || '—', alignment: 'center', wordBreak: 'break-all' })
  const number = text => ({ text, alignment: 'center', noWrap: true })
  const widths = d.sale
    ? [28, '*', 57, numeric(65), numeric(45), numeric(78)]
    : [28, '*', 98, 45, 125]
  const labels = d.sale
    ? ['S.No.', 'Description', 'HSN Code', ['Rate (', rupee, ')'], 'Quantity', ['Amount (', rupee, ')']]
    : ['S.No.', 'Product Description', 'Serial Number', 'Quantity', 'Accessories Returned']
  const body = [labels.map(text => ({ text, bold: true, alignment: 'center', ...productHeader }))]
  d.items.forEach((p, i) => {
    const description = [{ text: wrapIdentifiers(productDescription(p), /(\S{12,})/u), bold: true }]
    if (d.sale && p.model) description.push({ text: wrapIdentifiers('Model Number   ' + p.model) })
    if (d.sale && p.serial) description.push({ text: wrapIdentifiers('S/N   ' + p.serial, /(\S{12,})/u) })
    const hasRate = p.rate != null && p.rate !== ''
    const values = d.sale
      ? [
          { text: p.hsn ?? '', alignment: 'center', wordBreak: 'break-all' },
          number(hasRate ? money.format(p.rate) : ''), number(p.quantity ?? ''),
          number(hasRate && p.quantity ? fromPaise(p.amount) : ''),
        ]
      : [p.serial, p.quantity, p.accessories].map(centered)
    body.push([number(String(i + 1)), { stack: description }, ...values])
  })
  if (extra) body.push(widths.map(() => ''))
  if (d.sale) {
    body.push([
      { text: 'Total', bold: true, alignment: 'right', colSpan: 5, fillColor: bandFill }, '', '', '', '',
      { text: [rupee, fromPaise(d.total)], noWrap: true, bold: true, alignment: 'right', fillColor: bandFill },
    ])
    body.push([{ text: [{ text: 'Amount in words   :    ', bold: true }, amountInWords(d.total)],
      colSpan: 6 }, '', '', '', '', ''])
  }
  return {
    margin: [0, 8, 0, 5],
    table: { headerRows: 1, widths, body, heights: i => extra && i === d.items.length + 1 ? extra : undefined },
    layout: grid,
  }
}

function handover(d) {
  const rows = d.sale
    ? [['Accessories Supplied', d.accessories], ['Physical Condition', d.condition]]
    : [['Problem Reported', d.problem], ['Work Completed', d.work], ['Condition at Receipt', d.original],
       ['Payment Status', d.payment], ['Condition at Handover', d.condition]]
  rows.push(['Discrepancies', d.discrepancies])
  const content = []
  if (d.project) {
    // Use the saved handover quantities, never a later delivery's progress.
    const totals = [
      ['Ordered', 'ordered'], ['Previously delivered', 'delivered'],
      ['Delivered today', 'quantity'], ['Remaining', 'remaining'],
    ].map(([label, key]) => ({
      text: label + ': ' + d.items.reduce((sum, item) => sum + Number(item[key]), 0),
      bold: true, alignment: 'center',
    }))
    content.push({ table: { widths: ['22%', '30%', '26%', '22%'], body: [totals] }, layout: grid })
  }
  const details = rows.filter(([, value]) => value)
  if (details.length) content.push({ ...pairs(details, 125), margin: [7, 0, 7, 4] })
  return content
}

function signature(ink, delivery) {
  const sealed = delivery && ink?.sealed
  // Keep the end of narrow signatures under the seal without stretching the ink.
  const strokes = ink ? signaturePaths(ink.strokes, 136, 52, {
    color: '#112a83', rightEdge: sealed ? 148 : undefined,
  }) : ''
  const stamp = sealed ? `<g transform="translate(92 2) scale(0.84)">${companySeal()}
    <text x="80" y="57" font-family="Roboto" font-weight="bold" font-size="10"
      text-anchor="middle" fill="#211950">CHENNAI</text></g>` : ''
  return {
    alignment: 'center',
    svg: `<svg width="210" height="95" xmlns="http://www.w3.org/2000/svg">
      <g transform="translate(${sealed ? -6 : 25} -6)">${strokes}</g>${stamp}</svg>`,
  }
}

function signatures(d) {
  const panel = delivery => {
    const ink = delivery ? d.deliveryInk : d.receiverInk
    const at = ink && new Date(ink.signedAt)
    const rows = [
      [delivery ? 'Delivery Person’s Name' : 'Receiver’s Name', delivery ? d.person : d.receiver],
      ['Contact Number', phone(delivery ? d.phone : d.receiverPhone)],
      ...(at ? [['Signed at', signedDate.format(at) + ', ' + signedTime.format(at) + ' IST']] : []),
    ]
    return [{
      stack: [
        { ...pairs(rows, delivery ? 109 : 94), fontSize: 10, marginBottom: at ? 0 : 14 },
        signature(ink, delivery),
        { canvas: [{ type: 'line', x1: 0, y1: 0, x2: 178, y2: 0, lineWidth: 0.9 }], alignment: 'center' },
        { text: delivery ? 'Delivery Person’s Signature & Seal' : 'Receiver’s Signature',
          bold: true, alignment: 'center', marginTop: 4, fontSize: 11 },
      ],
    }]
  }
  const statement = d.discrepancies && !/^(none|nil|no|n\/a)$/i.test(d.discrepancies)
    ? 'I received the listed products and accessories, subject to the discrepancies recorded above.'
    : d.sale
      ? 'Received all the above goods in good condition and in the correct quantities.'
      : 'I inspected and received the serviced product and listed accessories.'
  return {
    unbreakable: true,
    stack: [
      panels(panel(false), panel(true)),
      { text: '(Refer to the Delivery Terms and Conditions on the following page.)',
        alignment: 'center', fontSize: 9, marginTop: 6 },
      { table: { widths: ['*'], body: [[{ text: statement }]] }, marginTop: 6, layout: grid },
    ],
  }
}

function documentBody(d, extra = 0) {
  const variant = d.project ? 'Project' : d.sale ? 'New Product' : 'After Service'
  return {
    info: { title: 'Delivery Challan – ' + variant + ' ' + d.number },
    pageSize: 'A4', pageMargins: [38, 38, 38, 38], background: frame,
    defaultStyle: { font: 'Roboto', fontSize: 10.3, color: 'black' },
    content: [
      ...header(d), parties(d), products(d, extra), ...handover(d), signatures(d),
      { id: 'challan-end', text: ' ', fontSize: 1 },
    ],
  }
}

export async function challanPdf(d) {
  // Measure the actual wrapped data first. Only expand the empty product grid
  // on short handovers, keeping long descriptions and both signatures intact.
  let extra = 0
  const definition = documentBody(d)
  definition.pageBreakBefore = node => {
    if (node.id === 'challan-end' && node.startPosition.pageNumber === 1) {
      extra = Math.floor(node.startPosition.pageInnerHeight + 38 - node.startPosition.top - 14)
    }
    return false
  }
  const natural = await renderReceipt(definition)
  const bytes = extra >= 16 ? await renderReceipt(documentBody(d, extra)) : natural
  return appendTerms(bytes, termsFile(d.sale))
}
