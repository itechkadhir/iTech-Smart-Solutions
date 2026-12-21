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

function letterhead() {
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
function money(amount) {
  if (!amount) return []
  return [{ text: '₹', font: 'Currency' }, amount.slice(1)]
}

function serviceDetails(ticket, report, amounts) {
  const engineer = report.engineer === 'other'
    ? report.otherEngineer
    : report.engineer
  const charges = money(amounts.base)
  if (amounts.gst) charges.push(' + 18% GST (', ...money(amounts.gst), ')')

  const rows = [
    ['Company Name', ticket.name],
    ['Address & Contact', [ticket.address, ticket.contact].filter(Boolean).join('\n')],
    ['Email ID', ticket.email],
    ['Mobile & WhatsApp Number', ticket.mobile],
    ['Service Product Description', report.product],
    ['Problem reported by the customer', ticket.issue],
    ['Type of service call', report.serviceType],
    ['Action Taken by the Service Engineer', report.action],
    ['Recommended Action', report.recommendation],
    ['Charges', charges],
    ['Total Amount', money(amounts.total)],
    ['Rupees in words', amounts.words],
    ['Service Engineer Name', engineer],
  ]

  return {
    table: {
      widths: [190, 8, '*'],
      body: rows.map(([label, value]) => [
        { text: label, fontSize: 9.4 },
        ':',
        { text: value ?? '' },
      ]),
    },
    layout: {
      hLineWidth: () => 0,
      vLineWidth: () => 0,
      paddingLeft: () => 0,
      paddingRight: () => 4,
      paddingTop: () => 5,
      paddingBottom: () => 5,
    },
    lineHeight: 1.2,
  }
}

function termsPage(serviceTerms) {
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

function acknowledgement({ strokes, name, signedAt }) {
  const points = strokes.flat()
  const xs = points.map(([x]) => x)
  const ys = points.map(([, y]) => y)
  const left = Math.min(...xs)
  const top = Math.min(...ys)
  const scale = Math.min(0.5, 125 / (Math.max(...xs) - left), 38 / (Math.max(...ys) - top))
  return [
    {
      width: 136,
      canvas: strokes.map(stroke => ({
        type: 'polyline',
        lineWidth: 1.2,
        points: stroke.map(([x, y]) => ({ x: 1 + (x - left) * scale, y: 1 + (y - top) * scale })),
      })),
    },
    {
      fontSize: 8,
      stack: ['Electronic acknowledgement', name, signedAt],
    },
  ]
}

export function reportDefinition(ticket, report, amounts, logo, terms, signature) {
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
        text: 'Date: ' + report.date.split('-').reverse().join('/') +
          '      S.No: ' + report.serial,
        alignment: 'right',
        marginBottom: 7,
      },
      serviceDetails(ticket, report, amounts),
      {
        unbreakable: true,
        columns: [
          { text: 'Signature & Seal', width: 194 },
          ...(signature ? [{ text: ':', width: 13 }, ...acknowledgement(signature)] : [':']),
        ],
        margin: [0, 5, 0, signature ? 4 : 42],
      },
      termsPage(terms),
    ],
  }
}
