import { usesServiceReportTerms } from './serviceReportTerms.js'
import { serviceLabel } from '../../shared/recordOptions.mjs'
import { currency, taxRateLabel } from './reportAmounts.js'
import { reportProductName, productIdentity, reportPricing, unitAmounts } from './reportPricing.js'

import { frame, mark } from './documentMarks.js'
import { coverageNote } from './amcCoverage.js'

export function letterhead() {
  return {
    columns: [
      { image: 'logo', width: 208 },
      {
        fontSize: 9.5,
        stack: [
          { text: 'iTech Smart Solutions India (P) Ltd.,', fontSize: 12 },
          '#3, 1st Street, Yashoda Nagar,',
          'Keelkattalai, Chennai 600117,',
          'Contact No: 8072806219 / 9841330858',
          'Email: support@itechsmartsolutions.com',
          'www.itechsmartsolutions.com',
          'G.S.T. No: 33AADCI7846L1Z7',
        ],
      },
    ],
    columnGap: 39,
  }
}

function heading(text) {
  return {
    text,
    bold: true,
    fontSize: 12,
    alignment: 'center',
    decoration: 'underline',
    margin: [0, 5, 0, 12],
  }
}

// The rupee glyph is supplied by the extended Latin font subset.
export function money(amount) {
  if (!amount) return []
  const [sign, digits] = amount.split('₹')
  return [sign, { text: '₹', font: 'Currency' }, digits]
}

function productRow(product, codePattern, mixed) {
  const { name, quantity, sgst, cgst } = product
  const unit = unitAmounts(product)
  const missing = () => ({ text: '—', alignment: 'right' })

  function price(paise, rate) {
    const value = currency.format(paise / 100)
    const amount = { text: money(value), alignment: 'right', noWrap: true }
    if (!rate) return amount
    // Only mixed-rate columns need a rate above each individual amount.
    return { ...amount, text: [rate + '%\n', ...amount.text] }
  }

  const label = product.tax118 && unit ? name + '\nTax (1.18%)' : name
  const row = [
    { text: wrapIdentifiers(label, codePattern) },
    { text: String(quantity), alignment: 'center' },
  ]
  if (!unit) return [...row, missing(), missing(), missing(), missing()]

  // Use the same per-unit split as the report, including any rounding by one paisa.
  return [
    ...row,
    price(unit.base),
    sgst ? price(unit.taxes[0][1] * quantity, mixed.sgst && sgst) : missing(),
    cgst ? price(unit.taxes.at(-1)[1] * quantity, mixed.cgst && cgst) : missing(),
    price(unit.total * quantity),
  ]
}

function productTable(products) {
  const numeric = width => ({ width, elasticWidth: true })
  // Seven-digit prices can widen the numeric columns for every row.
  const wide = products.some(item => Number(item.price) * item.quantity >= 1_000_000)
  const codePattern = wide ? /(\S{8,})/u : /(\S{16,})/u
  const priced = products.filter(item => !item.tax118 && item.price !== '')
  const rates = key => [...new Set(priced.map(item => item[key]).filter(rate => rate > 0))].sort((a, b) => a - b)
  const sgst = rates('sgst')
  const cgst = rates('cgst')
  const mixed = { sgst: sgst.length > 1, cgst: cgst.length > 1 }
  const headers = [
    'Product Name', 'Quantity', 'Unit Price',
    taxRateLabel('sgst', ...sgst), taxRateLabel('cgst', ...cgst), 'Total Amount',
  ]
  return {
    table: {
      widths: ['*', numeric(44), numeric(59), numeric(70), numeric(70), numeric(67)],
      headerRows: 1,
      keepWithHeaderRows: 1,
      dontBreakRows: true,
      body: [
        headers.map(text => ({ text, alignment: 'center' })),
        ...products.map(product => productRow(product, codePattern, mixed)),
      ],
    },
    fontSize: 9,
    margin: [0, 4, 0, 4],
    layout: {
      paddingLeft: () => 3,
      paddingRight: () => 3,
      paddingTop: () => 1.5,
      paddingBottom: () => 1.5,
      hLineWidth: () => 0.5,
      vLineWidth: () => 0.5,
    },
  }
}

// Remove only a standalone category subtitle paired with its own product.
function withoutCategorySubtitle(text, line) {
  if (!line?.categoryName || !text?.includes('\n')) return text
  const names = [line.product, productIdentity(line).name]
  const rows = text.split(/\r?\n/)
  const visible = rows.filter((row, index) =>
    !index || row.trim() !== line.categoryName || !names.includes(rows[index - 1].trim()),
  )
  return visible.length === rows.length ? text : visible.join('\n')
}

function serviceDetails(ticket, report, amounts, signature) {
  const engineer = report.engineer === 'other'
    ? report.otherEngineer
    : report.engineer
  const { service, products, extraProducts = [] } = reportPricing(report, ticket.products)
  const lines = ticket.products ?? [ticket]
  const ticketLines = new Map(lines.map(line => [line.id, line]))
  const description = lines.reduce(withoutCategorySubtitle, report.product)
  const items = products.map(item => ({
    ...item,
    name: withoutCategorySubtitle(item.name, ticketLines.get(item.id)),
  }))
  items.push(...extraProducts.map(item => ({ ...item, name: reportProductName(item) })))
  // Keep separately billed items and additional products itemized.
  const inline = !extraProducts.length && !products.some(p => p.price !== '') &&
    products.length <= 1 && (!products.length || (products[0].quantity === 1 && description?.includes(items[0].name)))
  if (inline || amounts.quotation) items.length = 0
  if (items.length && service.price) items.push({ ...service, name: 'Service charge', quantity: 1 })
  // Older snapshots can contain formatted lines without the original pricing fields.
  const chargeLines = items.length ? [] : amounts.lines ?? []
  const charges = chargeLines.map(line => [
    line.name,
    [
      line.quantity + ' × ', ...money(line.unit),
      ...(!amounts.quotation && line.rates ? [' + ' + line.rates] : []),
      ' = ', ...money(line.total),
    ],
  ])
  if (amounts.quotation) {
    charges.unshift(['Accepted quotation', amounts.quotation, true])
    if (amounts.discount) charges.push(['Subtotal', money(amounts.subtotal)], ['Discount', money(amounts.discount)])
  }
  if (chargeLines.length) {
    charges.push(['Before Tax', money(amounts.base)])
  }
  if (chargeLines.length && amounts.taxes?.length) {
    const taxes = amounts.taxes.flatMap(([label, amount], index) => [
      (index ? '   ' : '') + label + ' ', ...money(amount),
    ])
    charges.push(['Tax', taxes])
  }

  const phone = value => value?.replace(/^(\d{5})(\d{5})$/, '$1 $2')
  const rows = [
    [ticket.type === 'Individual' ? 'Customer Name' : 'Company Name', ticket.name],
    ['Address', ticket.address],
    ['Contact Person', ticket.contact || ticket.name],
    ['Contact Number', phone(ticket.mobile)],
    ['WhatsApp Number', phone(report.whatsapp)],
    ['Email ID', ticket.email],
    ['Service Product Description', description],
    [report.serviceType === 'Project' ? 'Customer Requirement' : 'Problem Reported by Customer', ticket.issue],
    ['Type of Service Call', serviceLabel(report.serviceType)],
    ...(report.amc ? [
      ['AMC Number', report.amc.number || 'Not recorded'],
      ['AMC Coverage', coverageNote(report.amc, report.date)],
    ] : []),
    ['Action Taken by Service Engineer', report.action],
    ['Engineer’s Recommendation', report.recommendation],
    ['Status of the Service Call', report.callStatus, true],
  ]
  const summary = []
  if (!items.length && !chargeLines.length) {
    const rate = service.tax118 ? 1.18 : service.sgst + service.cgst
    const total = money(amounts.total)
    const breakdown = amounts.gst ? [
      ...money(amounts.base), ' + ' + (rate ? rate + '% GST' : 'Tax') + ' (', ...money(amounts.gst), ') = ',
    ] : []
    summary.push(['Service Charges', total.length ? [...breakdown, ...total.map(part =>
      typeof part === 'string' ? { text: part, bold: true } : { ...part, bold: true })] : '—'])
  } else {
    summary.push(...charges, ['Total Amount', money(amounts.total), true])
  }
  summary.push(
    ['Amount in Words', amounts.words],
    ...(amounts.advance ? [['Advance Amount', money(amounts.advance)]] : []),
    ...(amounts.balance ? [['Balance Amount', money(amounts.balance)]] : []),
    ['Service Engineer Name', engineer],
  )
  const rating = report.rating
  const rated = Number.isInteger(rating) && rating >= 1 && rating <= 5
  const feedback = signature?.remarks?.trim()
  if (rated || feedback) {
    summary.push(['Customer Feedback', { stack: [
      ...(rated ? [{ columns: [
        { canvas: feedbackStars(rating), width: 93 },
        { text: ['', 'Poor', 'Fair', 'Good', 'Very Good', 'Excellent'][rating] },
      ] }] : []),
      ...(feedback ? [{ text: wrapIdentifiers(feedback), marginTop: rated ? 3 : 0 }] : []),
    ] }])
  }
  if (!items.length) return [detailsTable([...rows, ...summary], report.amc || summary.length > 4)]
  return [detailsTable(rows, true, report.amc), productTable(items), detailsTable(summary, true, report.amc)]
}

// Let pdfmake split long identifiers without changing word spacing in the
// surrounding prose or inserting hidden characters into copied text.
export function wrapIdentifiers(value, pattern = /(\S{16,})/u) {
  if (typeof value !== 'string') return value ?? ''
  const parts = value.split(pattern)
  if (parts.length === 1) return value
  return parts.map((text, index) => index % 2 ? { text, wordBreak: 'break-all' } : text)
}

function detailsTable(rows, compact = false, amc = false) {
  const padding = amc ? 0.5 : compact ? 1 : 2.5
  return {
    table: {
      widths: [178, 22, '*'],
      body: rows.map(([label, value, bold = false]) => [
        { text: wrapIdentifiers(label), bold },
        { text: ':', bold },
        value?.stack ? value : { text: wrapIdentifiers(value || '—', /(\S{24,})/u), bold },
      ]),
    },
    layout: {
      hLineWidth: () => 0, vLineWidth: () => 0,
      paddingLeft: () => 0, paddingRight: () => 4,
      paddingTop: () => padding, paddingBottom: () => padding,
    },
  }
}

function serviceReportPage(terms) {
  // The first nine clauses contain about half of the text in this revision.
  const clauses = terms.map(({ title, description }, i) => ({
    text: [{ text: (i + 1) + '. ' + title + ': ', bold: true }, description],
    marginBottom: i < 9 ? 2.5 : 7.3,
  }))
  return {
    pageBreak: 'before',
    stack: [
      heading('Service Terms and Conditions'),
      {
        columns: [{ stack: clauses.slice(0, 9) }, { stack: clauses.slice(9) }],
        columnGap: 14, fontSize: 7.5, lineHeight: 0.92,
      },
    ],
  }
}

export function termsPage(serviceTerms, warranty = false) {
  if (warranty) {
    // Keep the original signed snapshot's wording and numbering in reading order.
    const clauses = serviceTerms.map(({ title, description }, i) => ({
      text: [{ text: (i + 1) + '. ' + title + ': ', bold: true }, description],
      marginBottom: 5,
    }))
    const split = Math.ceil(clauses.length / 2)
    return {
      pageBreak: 'before',
      stack: [
        heading('Warranty Terms and Conditions'),
        {
          columns: [{ stack: clauses.slice(0, split) }, { stack: clauses.slice(split) }],
          columnGap: 16, fontSize: 8.5, lineHeight: 1.02,
        },
      ],
    }
  }
  return {
    pageBreak: 'before',
    stack: [
      heading('Service Terms and Conditions'),
      {
        ol: serviceTerms.map(({ title, description }) => ({
          text: [{ text: title + ': ', bold: true }, description],
          margin: [4, 0, 0, 5],
        })),
        margin: [15, 3, 0, 0],
        alignment: 'justify',
        fontSize: 9.9,
        lineHeight: 1.3,
        bold: false,
      },
    ],
  }
}

export function signatureDrawing(strokes) {
  const points = strokes.flat()
  const xs = points.map(([x]) => x)
  const ys = points.map(([, y]) => y)
  const left = Math.min(...xs)
  const top = Math.min(...ys)
  const scale = Math.min(0.5, 125 / (Math.max(...xs) - left), 38 / (Math.max(...ys) - top))
  return {
    width: 136,
    canvas: strokes.map(stroke => ({
      type: 'polyline',
      lineWidth: 1.2,
      points: stroke.map(([x, y]) => ({ x: 1 + (x - left) * scale, y: 1 + (y - top) * scale })),
    })),
  }
}

function feedbackStars(rating) {
  // Draw the stars so the PDF does not depend on a symbol font.
  const star = [
    [6, 0], [7.8, 4], [12, 4.6], [9, 7.6], [9.7, 12],
    [6, 9.8], [2.3, 12], [3, 7.6], [0, 4.6], [4.2, 4],
  ]
  return Array.from({ length: 5 }, (_, index) => ({
    type: 'polyline',
    points: star.map(([x, y]) => ({ x: x + index * 17, y })),
    closePath: true,
    lineWidth: 0.8,
    lineColor: 'black',
    ...(index < rating && { color: 'black' }),
  }))
}

function signedTime(value) {
  const at = new Date(value?.replace(' UTC', 'Z').replace(' ', 'T'))
  if (!Number.isFinite(at.getTime())) return value || ''
  return at.toLocaleDateString('en-GB', { timeZone: 'Asia/Kolkata' }) + ', ' +
    at.toLocaleTimeString('en-US', { hour:'2-digit', minute:'2-digit', timeZone:'Asia/Kolkata' })
}

function signatureColumn(ink, engineer) {
  const headings = engineer ? ['For iTech Smart Solutions India (P) Ltd.,', 'Service Engineer Signature & Seal']
    : ['Customer Name & Signature']
  return {
    stack: [
      { stack: headings, alignment: engineer ? 'center' : 'left', bold: true, fontSize: 11, marginBottom: engineer ? 3 : 18 },
      ...(ink ? [
        { ...mark(ink), alignment: engineer ? 'center' : 'left' },
        { text: wrapIdentifiers(ink.name), bold: true },
        { text: 'Signed at: ' + signedTime(ink.signedAt), fontSize: 9.5 },
      ] : [{ text: ' ', id: engineer ? 'engineer-space' : 'signature-space', marginBottom: 119 }]),
    ],
  }
}

function signatureBlock(customer, engineer, report) {
  return {
    id: 'signature-block', unbreakable: true, marginTop: 15,
    stack: [
      { columns: [signatureColumn(customer, false), signatureColumn(engineer, true)], columnGap: 20 },
      { text: report.amc ? '(Refer to the AMC Terms and Conditions on the following page.)' :
          report.warrantyVersion ? '(Refer to the Warranty Terms and Conditions on the following page.)' :
          '(Refer to the Service Terms and Conditions on the following page.)',
        alignment: 'center', fontSize: 9, marginTop: 15 },
    ],
  }
}

export function reportDefinition(ticket, report, amounts, logo, terms, signature, engineerSignature) {
  const [hour, minute] = (report.time || '').split(':')
  const clock = hour ? String(Number(hour) % 12 || 12).padStart(2,'0') + ':' + minute +
    (Number(hour) < 12 ? ' AM' : ' PM') : '—'
  return {
    info: { title: 'Service Report ' + (report.serial || ticket.id || '') },
    pageSize: 'A4', pageMargins: [45, 42, 45, 42],
    ...(report.amc && { amcVersion: report.amc.version }),
    images: { logo },
    defaultStyle: { font: 'Serif', fontSize: 10.5, color: 'black' },
    background: frame,
    content: [
      { ...letterhead(), bold: true },
      { ...heading('Service Report'), fontSize: 17, margin: [0,10,0,8] },
      {
        stack: [
          'Date: ' + (report.date?.split('-').reverse().join('/') || '—') + '      Time: ' + clock,
          { text: wrapIdentifiers('Service Report No: ' + (report.serial || '—')) },
          { text: wrapIdentifiers('Ticket Number: ' + (ticket.id || '—')) },
        ],
        alignment: 'right', bold: true, marginBottom: 10,
      },
      ...serviceDetails(ticket, report, amounts, signature),
      signatureBlock(signature, engineerSignature, report),
      ...(report.amc ? [] : [usesServiceReportTerms(report) && report.serviceReportVersion ? serviceReportPage(terms) : termsPage(terms, report.warrantyVersion)]),
    ],
  }
}
