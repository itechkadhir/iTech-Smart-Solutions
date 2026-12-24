import { currency } from './reportAmounts.js'
import { reportItems, unitAmounts } from './reportPricing.js'

// Keep each script run together for shaping. Existing Latin and monetary spans stay intact.
function reportText(value) {
  if (typeof value !== 'string' || !/[\u0900-\u097f\u0b80-\u0bff]/u.test(value)) return value
  return value.split(/([\u0b80-\u0bff\u200c\u200d]+|[\u0900-\u097f\u200c\u200d]+)/u)
    .filter(Boolean)
    .map(text => {
      if (/[\u0b80-\u0bff]/u.test(text)) return { text, font: 'Tamil' }
      if (/[\u0900-\u097f]/u.test(text)) return { text, font: 'Devanagari' }
      return text
    })
}

function pageFrame(page, { width, height }) {
  function border(inset, lineWidth) {
    return {
      type: 'rect',
      x: inset,
      y: inset,
      w: width - 2 * inset,
      h: height - 2 * inset,
      lineWidth,
      lineColor: 'black',
    }
  }

  return [
    { canvas: [border(26, 2.25), border(29, 0.8)] },
    {
      image: 'logo',
      width: 380,
      opacity: 0.12,
      absolutePosition: { x: (width - 380) / 2, y: height / 2 - 72 },
    },
  ]
}

export const company = {
  name: 'iTech Smart Solutions India (P) Ltd.',
  address: ['#3, 1st Street, Yashoda Nagar,', 'Keelkattalai, Chennai 600117,'],
  phone: '8072806219 / 9841330858',
  email: 'support@itechsmartsolutions.com',
  website: 'www.itechsmartsolutions.com',
  gstin: '33AADCI7846L1Z7',
}

function letterhead() {
  return {
    columns: [
      { image: 'logo', width: 208 },
      {
        fontSize: 9.5,
        stack: [
          { text: company.name + ',', fontSize: 12 },
          ...company.address,
          'Contact No: ' + company.phone,
          'Email: ' + company.email,
          company.website,
          'G.S.T. No: ' + company.gstin,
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
function money(amount) {
  if (!amount) return []
  if (amount === '—') return [amount]
  const [sign, digits] = amount.split('₹')
  return [sign, { text: '₹', font: 'Currency' }, digits]
}

function productRow(product) {
  const { name, quantity, sgst, cgst } = product
  const unit = unitAmounts(product)
  const missing = () => ({ text: '—', alignment: 'right' })

  function price(paise, rate) {
    const value = currency.format(paise / 100)
    const prefix = rate ? [rate + '%  '] : []
    return {
      text: [...prefix, ...money(value)],
      alignment: 'right',
      fontSize: Math.min(9, 100 / value.length),
    }
  }

  // Allow long model codes to wrap within the product column.
  const label = name.replace(/([!-~]{16})(?=[!-~])/gu, '$1\u200b')
  const row = [
    { text: reportText(product.tax118 && unit ? label + '\nTax (1.18%)' : label) },
    { text: String(quantity), alignment: 'center' },
  ]
  if (!unit) return [...row, missing(), missing(), missing(), missing()]

  // Use the same per-unit split as the report, including any rounding by one paisa.
  return [
    ...row,
    price(unit.base),
    sgst ? price(unit.taxes[0][1] * quantity, sgst) : missing(),
    cgst ? price(unit.taxes.at(-1)[1] * quantity, cgst) : missing(),
    price(unit.total * quantity),
  ]
}

function productTable(products) {
  const headers = ['Product Name', 'Quantity', 'Unit Price', 'SGST', 'CGST', 'Total Amount']
  return {
    table: {
      widths: ['*', 44, 59, 70, 70, 67],
      headerRows: 1,
      keepWithHeaderRows: 1,
      dontBreakRows: true,
      body: [
        headers.map(text => ({ text, alignment: 'center' })),
        ...products.map(productRow),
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

function serviceDetails(ticket, report, amounts) {
  const engineer = report.engineer === 'other'
    ? report.otherEngineer
    : report.engineer
  const items = reportItems(report, ticket.products)
  // Older snapshots can contain formatted lines without the original pricing fields.
  const chargeLines = items.length ? [] : amounts.lines ?? []
  const charges = chargeLines.map(line => [
    line.name,
    [
      line.quantity + ' × ', ...money(line.unit),
      ...(line.rates ? [' + ' + line.rates] : []),
      ' = ', ...money(line.total),
    ],
  ])
  if (!items.length) {
    charges.push([amounts.lines ? 'Before Tax' : 'Charges', money(amounts.base)])
  }
  if (!items.length && amounts.taxes?.length) {
    const taxes = amounts.taxes.flatMap(([label, amount], index) => [
      (index ? '   ' : '') + label + ' ', ...money(amount),
    ])
    charges.push(['Tax', taxes])
  }

  const rows = [
    ['Company Name', ticket.name],
    ['Address details & Contact', [ticket.address, ticket.contact].filter(Boolean).join('\n')],
    ['Email ID', ticket.email],
    ['Mobile & WhatsApp Number', ticket.mobile],
    ['Service Product Description', report.product],
    ...(ticket.requestType === 'Product sales'
      ? []
      : [['Problem reported by the customer', ticket.issue]]),
    ['Type of service call', report.serviceType],
    ['Action Taken by the Service Engineer', report.action],
    ["Service Engineer's Recommendation", report.recommendation],
  ]
  const summary = [
    ...charges,
    ['Total Amount', money(amounts.total)],
    ['Rupees in words', amounts.words],
    ...(amounts.advance ? [['Advance Amount', money(amounts.advance)]] : []),
    ...(amounts.balance ? [['Balance Amount', money(amounts.balance)]] : []),
    ['Service Engineer Name', engineer],
  ]

  if (!items.length) return [detailsTable([...rows, ...summary])]
  return [
    detailsTable(rows),
    productTable(items),
    // Keep the amounts together below the table and reserve room for the signature.
    detailsTable(summary, summary.length - 1),
  ]
}

function detailsTable(rows, compactRows = 0) {
  const pricePadding = index => index < compactRows ? 1 : 5

  return {
    table: {
      widths: [190, 8, '*'],
      body: rows.map(([label, value]) => [
        { text: label, fontSize: 9.4 },
        ':',
        { text: reportText(value ?? '') },
      ]),
    },
    layout: {
      hLineWidth: () => 0,
      vLineWidth: () => 0,
      paddingLeft: () => 0,
      paddingRight: () => 4,
      paddingTop: pricePadding,
      paddingBottom: pricePadding,
    },
    lineHeight: 1.2,
  }
}

export function termsPage(serviceTerms) {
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

export function signatureInk(strokes) {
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

function engineerSignature(strokes, stamp) {
  const height = 52
  const stack = [{ text: 'Service Engineer Signature & Seal', marginBottom: 5 }]
  if (stamp) {
    stack.push({ image: stamp, height, alignment: 'center', opacity: 0.68, marginBottom: strokes?.length ? -height : 0 })
  }
  if (strokes?.length) {
    const { canvas } = signatureInk(strokes)
    const points = canvas.flatMap(line => line.points)
    const inset = (height - Math.max(...points.map(point => point.y))) / 2
    stack.push({ canvas, alignment: 'center', margin: [0, inset, 0, inset] })
  }
  return { stack, alignment: 'center', marginBottom: !stamp && !strokes?.length ? height : 0 }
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

function signatureBlock(signature, rating, stamp, engineerStrokes) {
  const customer = [{ text: 'Customer Signature', marginBottom: signature ? 5 : 49 }]
  if (signature) {
    const { strokes, name, signedAt } = signature
    customer.push({
      columns: [
        signatureInk(strokes),
        {
          fontSize: 8,
          stack: ['Electronic acknowledgement', { text: reportText(name) }, signedAt],
        },
      ],
    })
  }
  if (Number.isInteger(rating) && rating >= 1 && rating <= 5) {
    customer.push({
      marginTop: 5,
      columns: [
        { canvas: feedbackStars(rating), width: 136 },
        { text: 'Customer feedback', fontSize: 8 },
      ],
    })
  }
  return {
    unbreakable: true,
    columns: [
      { width: 270, stack: customer },
      engineerSignature(engineerStrokes, stamp),
    ],
    margin: [0, 5, 0, 4],
  }
}

export function reportDefinition(ticket, report, amounts, logo, terms, signature, stamp, engineerStrokes) {
  return {
    info: { title: 'Service Report ' + report.serial },
    pageSize: 'A4',
    pageMargins: [43, 42, 43, 76],
    images: { logo },
    defaultStyle: { font: 'Serif', fontSize: 10, bold: true },
    background: pageFrame,
    footer: {
      text: 'Refer to the Service Terms and Conditions on the last page.',
      alignment: 'center',
      fontSize: 9,
      marginTop: 14,
    },
    content: [
      letterhead(),
      heading('Service Report'),
      {
        text: reportText('Date: ' + report.date.split('-').reverse().join('/') +
          '      S.No: ' + report.serial),
        alignment: 'right',
        marginBottom: 7,
      },
      ...serviceDetails(ticket, report, amounts),
      signatureBlock(signature, report.rating, stamp, engineerStrokes),
      termsPage(terms),
    ],
  }
}

export { heading, letterhead, money, pageFrame, reportText }
