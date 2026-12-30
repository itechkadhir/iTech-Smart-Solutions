import { productHeader, quotationColors } from '../frontend/src/quotationDefinition.js'
import { productDescription } from '../shared/recordOptions.mjs'
import { letterhead, wrapIdentifiers } from '../frontend/src/reportDefinition.js'
import { amountInWords } from '../frontend/src/reportAmounts.js'
import { renderReceipt } from './signing/pdf.js'
import { frame, mark, appendTerms } from './receiptPdf.js'

export const termsFile = (sale) =>
  new URL(sale ? './newProductTerms.pdf' : './afterServiceTerms.pdf', import.meta.url)
const money = new Intl.NumberFormat('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
// Format the stored integer directly so even the largest totals retain every paisa.
const fromPaise = (paise) => money.format(paise + 'e-2')
const rupee = { text: '₹', font: 'Currency', bold: true }
const phone = (n) => n.replace(/^(\d{5})(\d{5})$/, '$1 $2')
function clock(value) {
  const [hour, min] = value.split(':')
  return (
    String(Number(hour) % 12 || 12).padStart(2, '0') + ':' + min + (Number(hour) < 12 ? ' AM' : ' PM')
  )
}
const field = (text) => ({ text: text || '—', wordBreak: /\S{17}/.test(text) ? 'break-all' : 'normal' })
const headerField = (value) => ({ text: wrapIdentifiers(value || '—', /(\S{17,}|[^\s/-]{10,})/u) })
function pairs(rows, width, format = field) {
  return {
    table: {
      widths: [width, 7, '*'],
      body: rows.map(([label, value]) => [{ text: label, bold: true }, ':', format(value)]),
    },
    layout: {
      hLineWidth: () => 0,
      vLineWidth: () => 0,
      paddingLeft: () => 0,
      paddingRight: () => 0,
      paddingTop: () => 1,
      paddingBottom: () => 1,
    },
  }
}

function products(d) {
  // Keep the usual table proportions, borrowing space from Description only
  // when a formatted rate, quantity or amount is wider than its column.
  const numeric = width => ({ width, elasticWidth: true })
  const centered = value => ({ ...field(value), alignment: 'center' })
  const number = text => ({ text, alignment: 'center', noWrap: true })
  const widths = d.sale
    ? [27, '*', 58, numeric(64), numeric(33), numeric(78)]
    : [27, '*', 98, 35, 128]
  const header = d.sale
    ? ['S.No.', 'Description', 'HSN Code', ['Rate (', rupee, ')'], 'Qty', ['Amount (', rupee, ')']]
    : ['S.No.', 'Product Description', 'Serial Number', 'Qty', 'Accessories Returned']
  const quoted = d.sale && d.quotation
  const body = [header.map((text) => ({ text, bold: true, alignment: 'center', ...(quoted && productHeader) }))]
  d.items.forEach((p, i) => {
    const description = productDescription(p) + (d.sale && p.serial ? '\nS/N: ' + p.serial : '')
    const values = d.sale
      ? [
          { text: p.hsn ?? '', alignment: 'center', wordBreak: 'break-all' },
          number(money.format(p.rate)),
          number(p.quantity),
          number(fromPaise(p.amount)),
        ]
      : [p.serial, p.quantity, p.accessories].map(centered)
    body.push([
      { text: String(i + 1), alignment: 'center' },
      d.sale ? { text: wrapIdentifiers(description, /(\S{13,})/u) } : field(description),
      ...values,
    ])
  })
  if (d.sale)
    body.push([
      { text: ['Total: ', rupee, fromPaise(d.total)], bold: true, alignment: 'right', colSpan: 6,
        ...(quoted && { fillColor: quotationColors.bandFill }) },
      '',
      '',
      '',
      '',
      '',
    ])
  return {
    margin: [0, 11, 0, 7],
    table: { headerRows: 1, widths, body },
    layout: {
      ...(quoted && { hLineColor: () => quotationColors.border, vLineColor: () => quotationColors.border }),
      hLineWidth: () => 0.65,
      vLineWidth: () => 0.65,
      paddingTop: () => 3,
      paddingBottom: () => 3,
    },
  }
}

// Use only the saved lines on this challan. Later deliveries must never change
// the quantities shown when this handover was recorded.
function projectQuantities(items) {
  const totals = [
    ['Ordered', 'ordered'],
    ['Previously delivered', 'delivered'],
    ['Delivered today', 'quantity'],
    ['Remaining', 'remaining'],
  ].map(([label, key]) => ({
    text: label + ': ' + items.reduce((sum, item) => sum + Number(item[key]), 0),
    bold: true,
    alignment: 'center',
  }))
  return {
    margin: [0, 3, 0, 8],
    table: { widths: ['22%', '30%', '26%', '22%'], body: [totals], dontBreakRows: true },
    layout: {
      hLineWidth: () => 0.65,
      vLineWidth: () => 0.65,
      paddingTop: () => 3,
      paddingBottom: () => 3,
    },
  }
}

function signature(d, delivery) {
  const ink = delivery ? d.deliveryInk : d.receiverInk
  const who = delivery ? d.person : d.receiver
  const contact = delivery ? d.phone : d.receiverPhone
  const heading = delivery
    ? ['For iTech Smart Solutions India (P) Ltd.,', 'Delivery Person’s Signature & Seal']
    : ['Receiver’s Name & Signature']
  const at = ink && new Date(ink.signedAt)
  const name = field(contact ? who + ' · ' + phone(contact) : who)
  const signedAt = at
    ? 'Signed at: ' +
      at.toLocaleDateString('en-GB', { timeZone: 'Asia/Kolkata' }) +
      ', ' +
      at.toLocaleTimeString('en-US', {
        hour: '2-digit',
        minute: '2-digit',
        timeZone: 'Asia/Kolkata',
      })
    : ' '
  if (d.project) {
    const height = 54
    return {
      alignment: 'center',
      marginRight: delivery ? 0 : 40,
      stack: [
        { stack: heading, bold: true, fontSize: 11, marginBottom: delivery ? 0 : 15 },
        ...(ink ? [{ ...mark(ink), height, alignment: 'center' }] : []),
        {
          marginTop: ink ? 1 : height + 1,
          canvas: [{ type: 'line', x1: 0, y1: 0, x2: 166, y2: 0, lineWidth: 0.8 }],
        },
        { ...name, marginTop: 2 },
        ...(at ? [{ text: signedAt, fontSize: 9 }] : []),
      ],
    }
  }
  return {
    stack: [
      {
        stack: heading,
        bold: true,
        alignment: delivery ? 'center' : 'left',
        fontSize: 11,
        marginBottom: delivery ? 2 : 17,
      },
      ink ? mark(ink) : { text: ' ', marginTop: 94 },
      { ...name, bold: true, alignment: delivery ? 'center' : 'left' },
      { text: signedAt, alignment: delivery ? 'center' : 'left', fontSize: 9 },
    ],
  }
}

function columns(left, right, line) {
  return line
    ? {
        table: { widths: ['*', '*'], body: [[left, right]] },
        layout: {
          hLineWidth: () => 0,
          vLineWidth: (i) => (i === 1 ? 0.6 : 0),
          paddingTop: () => 0,
          paddingBottom: () => 0,
          paddingLeft: (i) => (i ? 16 : 0),
          paddingRight: (i) => (i ? 0 : 16),
        },
      }
    : { columns: [left, right], columnGap: 32 }
}

export async function challanPdf(d) {
  const variant = d.project ? 'Project' : d.sale ? 'New Product' : 'After Service'
  const projectDraft = d.project && !d.receiverInk && !d.deliveryInk
  const title = 'Delivery Challan – ' + variant
  const refs = d.sale
    ? [
        ['Quotation No.', d.quotation],
        ['Buyer’s Order No.', d.order],
      ]
    : [
        ['Product Receipt No.', d.receipt],
        ['Service Type', d.service],
      ]
  const notes = d.sale
    ? [
        ['Accessories Supplied', d.accessories],
        ['Physical Condition', d.condition],
      ]
    : [
        ['Problem Reported', d.problem],
        ['Work Completed', d.work],
        ['Condition at Receipt', d.original],
        ['Condition at Handover', d.condition],
        ['Payment Status', d.payment],
      ]
  const sender = {
    stack: [
      { text: 'Consignor (Sender)', bold: true, decoration: 'underline', fontSize: 11, marginBottom: 4 },
      { text: 'iTech Smart Solutions India (P) Ltd.,', bold: true },
      '#3, 1st Street, Yashoda Nagar,',
      'Keelkattalai, Chennai 600117.',
      '8072806219 / 9841330858',
      'support@itechsmartsolutions.com',
      'GSTIN: 33AADCI7846L1Z7',
      'CIN: U72900TN2015PTC099158',
    ],
  }
  const receiver = {
    stack: [
      {
        text: 'Consignee (Receiver)',
        bold: true,
        decoration: 'underline',
        fontSize: 11,
        marginBottom: 4,
      },
      { ...field(d.customer.name), bold: true },
      field(d.address),
      field('Contact: ' + d.receiver + (d.receiverPhone ? ', ' + phone(d.receiverPhone) : '')),
      field(d.customer.email),
      field('GSTIN: ' + (d.gst || '—')),
    ],
  }
  const statement = !/^(none|nil|no|n\/a)$/i.test(d.discrepancies)
    ? 'I received the listed products and accessories, subject to the discrepancies recorded above.'
    : d.sale
      ? 'I received the listed goods and accessories in good condition and in the stated quantities.'
      : 'I inspected and received the serviced product and listed accessories.'
  const bytes = await renderReceipt({
    info: { title: title + ' ' + d.number },
    pageSize: 'A4',
    pageMargins: [45, 42, 45, 42],
    background: frame,
    defaultStyle: {
      font: 'Serif', fontSize: 10.3, color: 'black',
      ...(d.project && d.items.length > 1 && { lineHeight: 0.94 }),
    },
    content: [
      { ...letterhead(), bold: true },
      {
        text: title,
        alignment: 'center',
        bold: true,
        decoration: 'underline',
        fontSize: 17,
        margin: [0, 10, 0, 12],
      },
      columns(
        pairs(
          [
            ['Delivery Challan No.', d.number],
            ['Delivery Date', d.date.split('-').reverse().join('/')],
            ['Ticket Number', d.ticketId],
            ...(d.project ? [['Project', d.project], ['Delivery Type', d.deliveryType]] : []),
            ...refs,
          ],
          111,
          headerField,
        ),
        pairs(
          [
            ['E-Way Bill No.', d.eway],
            ['Mode of Transport', d.transport],
            ['Vehicle Number', d.vehicle],
            ['Delivery Time', clock(d.time)],
          ],
          105,
          headerField,
        ),
        !d.sale,
      ),
      { ...columns(sender, receiver, !d.sale), marginTop: 12 },
      products(d),
      ...(d.project ? [projectQuantities(d.items)] : []),
      ...(d.sale
        ? [
            {
              text: [{ text: 'Amount in Words: ', bold: true }, amountInWords(d.total)],
              marginBottom: 8,
            },
          ]
        : []),
      pairs([...notes, ['Discrepancies', d.discrepancies]], 133),
      {
        unbreakable: true,
        stack: [
          { text: statement, margin: projectDraft ? [0, 12, 0, 20] : [0, 8, 0, 12] },
          { columns: [signature(d, false), signature(d, true)], columnGap: 20 },
          {
            text:
              '(Refer to the ' +
              (d.sale ? 'New Product' : variant) +
              ' Delivery Terms and Conditions on the following page.)',
            alignment: 'center',
            fontSize: 9,
            marginTop: projectDraft ? 20 : 12,
          },
        ],
      },
    ],
  })
  return appendTerms(bytes, termsFile(d.sale))
}
