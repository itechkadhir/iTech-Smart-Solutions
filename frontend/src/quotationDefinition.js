import { company, inr } from './quotation.js'
import { taxRateLabel, unitAmounts } from './reportAmounts.js'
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
const identifier = /(\S{18,}|[^\s/-]{10,})/u
function line(value, pattern) {
  const text = value || '—'
  const parts = text.split('₹').flatMap((part, i) => (i ? [rupee, part] : [part]))
  // Preserve natural breaks in ordinary codes like QT-2026-2027/0124.
  if (pattern) return { text: parts.flatMap(part => wrapIdentifiers(part, pattern)) }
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
                body: details.map(([key, value]) => [key, ':', line(value, identifier)]),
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

function taxColumns(rows) {
  const columns = []
  for (const key of ['sgst', 'cgst', 'igst']) {
    const rates = [...new Set(rows.map(row => row[key]).filter(rate => rate > 0))].sort((a, b) => a - b)
    if (rates.length) columns.push({ key, label: taxRateLabel(key, ...rates), mixed: rates.length > 1 })
  }
  return columns.length ? columns : [{ label: 'GST (0%)' }]
}

function productTaxes(row) {
  // Older inclusive quotes rounded each unit before multiplying by quantity.
  if (row.inclusive && row.gross - row.amount !== row.taxes.reduce((sum, [, value]) => sum + value, 0)) {
    const unit = unitAmounts({ ...row, sgst: row.igst || row.sgst })
    return row.taxes.map(([label], index) => [label, unit.taxes[index][1] * row.quantity])
  }
  return row.taxes
}

function products(rows) {
  const showHsn = rows.some(row => row.hsn !== undefined)
  const taxes = taxColumns(rows)
  const compact = taxes.length > 1
  const crowded = taxes.length === 3 && showHsn
  const pattern = crowded ? /([A-Z]{6,}|\S{10,})/u : identifier
  const labels = [
    'S.No.',
    'Product Description',
    ...(showHsn ? ['HSN Code'] : []),
    'Qty',
    ['Unit Price (', rupee, ')'],
    ...taxes.map(column => column.label),
    ['Amount incl. GST (', rupee, ')'],
  ]
  // Cap the space large amounts can take from the description. Noto Serif
  // uses 0.559 em per digit and 0.25 em for commas and the decimal point.
  function number(paise, maxWidth) {
    const text = inr(paise).replace('₹', '')
    const digits = text.replace(/[,.]/g, '').length
    const em = digits * 0.56 + (text.length - digits) * 0.25
    const fontSize = Math.min(10, maxWidth / em)
    // Match the normal row baseline using the same font's ascender.
    return { text, alignment: 'right', noWrap: true, fontSize, marginTop: (10 - fontSize) * 1.069 }
  }
  // The product amounts and their tax components precede the quotation discount.
  function taxCells(row) {
    const amounts = new Map(productTaxes(row))
    return taxes.map(({ key, mixed }) => {
      if (!key) return number(0, 54)
      const rate = row[key]
      const amount = amounts.get(taxRateLabel(key, rate))
      if (amount === undefined) return { text: '—', alignment: 'right' }
      const cell = number(amount, crowded ? 54 : 66)
      if (mixed) cell.text = rate + '%\n' + cell.text
      return cell
    })
  }
  const numeric = width => ({ width, elasticWidth: true })
  return {
    layout: compact ? { ...grid, paddingLeft: () => 2, paddingRight: () => 2 } : grid,
    marginBottom: 6,
    fontSize: 10,
    table: {
      headerRows: 1,
      widths: [
        compact ? 26 : 30, '*', ...(showHsn ? [54] : []), compact ? 24 : 32,
        numeric(compact ? 60 : 78), ...taxes.map(() => numeric(54)), numeric(compact ? 78 : 112),
      ],
      body: [
        labels.map((text) => ({ text, alignment: 'center', bold: true,
          ...(showHsn ? productHeader : { fillColor: bandFill }) })),
        ...rows.map((row, i) => [
          { text: String(i + 1), alignment: 'center' },
          { stack: [
            line(row.brand ? row.brand + ' ' + row.name : row.name, pattern),
            ...(row.description ? [line(row.description, pattern)] : []),
          ] },
          ...(showHsn ? [{ text: row.hsn ?? '', alignment: 'center', noWrap: true }] : []),
          { text: row.quantity, alignment: 'center', wordBreak: 'break-all' },
          number(row.unit, crowded ? 60 : 78),
          ...taxCells(row),
          number(row.gross, crowded ? 78 : compact ? 85 : 112),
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
