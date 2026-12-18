import pdfMake from 'pdfmake/build/pdfmake'
import regular from '@fontsource/noto-serif/files/noto-serif-latin-400-normal.woff?inline'
import bold from '@fontsource/noto-serif/files/noto-serif-latin-700-normal.woff?inline'
import currency from '@fontsource/noto-serif/files/noto-serif-latin-ext-700-normal.woff?inline'
import logo from './assets/itech-smart.png?inline'
import { serviceTerms } from './serviceTerms.js'

pdfMake.addVirtualFileSystem({
  'regular.woff': regular.split(',')[1],
  'bold.woff': bold.split(',')[1],
  'currency.woff': currency.split(',')[1],
})

pdfMake.addFonts({
  Serif: { normal: 'regular.woff', bold: 'bold.woff' },
  Currency: { normal: 'currency.woff', bold: 'currency.woff' },
})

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

function termsPage() {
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

export function createReportPdf(ticket, report, amounts) {
  return pdfMake.createPdf({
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
          ':',
        ],
        margin: [0, 5, 0, 42],
      },
      termsPage(),
    ],
  })
}
