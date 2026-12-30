import { company, inr } from './quotation.js'
import { letterhead, money, wrapIdentifiers } from './reportDefinition.js'

const day = (value) => (value ? value.split('-').reverse().join('/') : '—')
const label = (text) => ({ text, bold: true, fontSize: 12, decoration: 'underline', marginBottom: 5 })
const rupee = { text: '₹', font: 'Currency' }
export const quotationColors = { panelFill: '#f1f6fc', bandFill: '#c3daf1', border: '#799aba' }
const { panelFill, bandFill, border } = quotationColors
export const productHeader = { fillColor: '#1e4569', color: 'white' }
const grid = {
  hLineWidth: () => 0.65,
  vLineWidth: () => 0.65,
  hLineColor: () => border,
  vLineColor: () => border,
  paddingLeft: () => 4,
  paddingRight: () => 4,
  paddingTop: () => 2,
  paddingBottom: () => 2,
}
function line(value, narrow = false) {
  const text = value || '—'
  const parts = text.split('₹').flatMap((part, i) => (i ? [rupee, part] : [part]))
  // Preserve natural breaks in ordinary codes like QT-2026-2027/0124.
  if (narrow) return { text: parts.flatMap(part => wrapIdentifiers(part, /(\S{18,}|[^\s/-]{10,})/u)) }
  return {
    text: parts.length === 1 ? text : parts,
    wordBreak: /\S{18}/u.test(text) ? 'break-all' : 'normal',
  }
}

function parties(q) {
  const ticket = q.ticketDate || /^(iTSS\d{4}-\d{4}\/|JOB-)/i.test(q.reference)
  const details = [
    ['Quotation No.', q.number],
    ['Quotation Date', day(q.date)],
    ['Valid Until', day(q.valid)],
    [ticket || !q.reference ? 'Ticket Number' : 'Reference', q.ticketId || q.reference],
    ['Ticket Date', day(q.ticketDate)],
    ...(q.ticketId && q.reference && q.reference !== q.ticketId ? [['Reference', q.reference]] : []),
  ]
  // A shared row keeps the boxes level when either side wraps.
  return {
    layout: {
      ...grid,
      paddingLeft: column => column === 1 ? 0 : 8,
      paddingRight: column => column === 1 ? 0 : 8,
      paddingTop: () => 5,
      paddingBottom: () => 5,
    },
    table: {
      widths: ['*', 14, '*'],
      body: [[
        {
          fillColor: panelFill,
          stack: [
            label('Quote To'),
            { ...line(q.name), bold: true },
            line(q.address),
            line('Contact Person: ' + (q.contact || '—')),
            line('Contact Number: ' + (q.mobile?.replace(/^(\d{5})(\d{5})$/, '$1 $2') || '—')),
            line('Email ID: ' + (q.email || '—')),
            line('GSTIN: ' + (q.gst || '—')),
          ],
        },
        { text: '', border: [false, false, false, false] },
        {
          fillColor: panelFill,
          stack: [
            label('Quotation Details'),
            {
              table: {
                widths: [81, 8, '*'],
                body: details.map(([key, value]) => [key, ':', line(value, true)]),
              },
              layout: {
                hLineWidth: () => 0,
                vLineWidth: () => 0,
                paddingLeft: () => 0,
                paddingRight: () => 0,
                paddingTop: () => 1,
                paddingBottom: () => 2,
              },
            },
          ],
        },
      ]],
    },
  }
}

function products(rows) {
  // Preserve the original layout for documents issued before HSN capture.
  const showHsn = rows.some(row => row.hsn !== undefined)
  const labels = [
    'S.No.',
    'Product Description',
    ...(showHsn ? ['HSN Code'] : []),
    'Qty',
    ['Unit Price (', rupee, ')'],
    'GST',
    ['Amount incl. GST (', rupee, ')'],
  ]
  const number = (paise) => ({
    text: inr(paise).replace('₹', ''),
    alignment: 'right',
    noWrap: true,
  })
  return {
    layout: grid,
    marginBottom: 6,
    fontSize: 10,
    table: {
      headerRows: 1,
      widths: [30, '*', ...(showHsn ? [54] : []), 32, { width: 78, elasticWidth: true }, 38, { width: 112, elasticWidth: true }],
      body: [
        labels.map((text) => ({ text, alignment: 'center', bold: true,
          ...(showHsn ? productHeader : { fillColor: bandFill }) })),
        ...rows.map((row, i) => [
          { text: String(i + 1), alignment: 'center' },
          { stack: [line(row.brand ? row.brand + ' ' + row.name : row.name, true), ...(row.description ? [line(row.description, true)] : [])] },
          ...(showHsn ? [{ text: row.hsn ?? '', alignment: 'center', noWrap: true }] : []),
          { text: row.quantity, alignment: 'center', wordBreak: 'break-all' },
          number(row.unit),
          { text: (row.igst || row.sgst + row.cgst) + '%', alignment: 'center' },
          number(row.gross),
        ]),
      ],
    },
  }
}

function amounts(totals) {
  const lines = totals.summary.slice()
  const taxes = lines.slice(3, -1).sort(([a], [b]) => a.localeCompare(b))
  lines.splice(3, taxes.length, ...taxes)
  return {
    columns: [
      { text: '' },
      {
        width: 225,
        unbreakable: true,
        layout: {
          ...grid,
          paddingTop: () => 1,
          paddingBottom: () => 1,
          fillColor: index => index === lines.length - 1 ? bandFill : panelFill,
        },
        table: {
          widths: ['*', { width: 99, elasticWidth: true }],
          body: lines.map(([key, value], i) => {
            const bold = i === lines.length - 1
            const name = bold ? 'Grand Total' : key === 'Taxable amount' ? 'Taxable Amount' : key
            return [
              { text: name, bold },
              { text: money(value), bold, alignment: 'right', noWrap: true },
            ]
          }),
        },
      },
    ],
    columnGap: 15,
  }
}

function closing(q, { qr, signature }) {
  return {
    unbreakable: true,
    stack: [
      {
        columns: [
          qr === null ? { text: 'DEMO ONLY — No payment due', bold: true } : {
            stack: [
              label('Bank Account Details'),
              'Tamilnad Mercantile Bank',
              'A/c No.: 227150050800363',
              'IFSC: TMBL0000227',
              'Branch: Madipakkam',
              { image: qr, width: 105, margin: [10, 3, 0, 0] },
            ],
          },
          {
            alignment: 'center',
            stack: [
              { text: 'For ' + company[0] + ',', bold: true, marginBottom: 3 },
              signature ? { ...signature, alignment: 'center' } : { text: ' ', marginTop: 94 },
              { text: 'Authorized Signature & Seal', bold: true, marginTop: 3 },
              ...(q.signer ? [{ ...line(q.signer), bold: true }] : []),
            ],
          },
        ],
        columnGap: 20,
      },
      {
        text: '(Refer to the Quotation Terms and Conditions on the following page.)',
        alignment: 'center',
        fontSize: 9,
        marginTop: 7,
      },
    ],
  }
}

export function quotationDefinition(q, totals, assets) {
  return {
    info: { title: 'Quotation ' + q.number },
    pageSize: 'A4',
    pageMargins: [45, 42, 45, 42],
    background: assets.frame,
    defaultStyle: { font: 'Serif', fontSize: 10.5, color: 'black' },
    content: [
      { ...letterhead(), bold: true },
      {
        text: 'Quotation',
        alignment: 'center',
        decoration: 'underline',
        bold: true,
        fontSize: 18,
        margin: [0, 6, 0, 6],
      },
      parties(q),
      { columns: [{ text: 'Subject:', width: 48, bold: true }, line(q.subject)], margin: [0, 6, 0, 6] },
      products(totals.rows),
      amounts(totals),
      { text: [{ text: 'Amount in Words: ', bold: true }, totals.words], margin: [0, 6, 0, 8] },
      closing(q, assets),
    ],
  }
}
