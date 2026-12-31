import { productDescription } from '../shared/recordOptions.mjs'
import { amountInWords } from '../frontend/src/reportAmounts.js'
import { amcTotals, period } from '../shared/amc.mjs'
import { renderReceipt } from './signing/pdf.js'
import { frame, mark, appendTerms } from './receiptPdf.js'
import { wrapIdentifiers } from '../frontend/src/reportDefinition.js'

export const termsFile = new URL('./amcTerms.pdf', import.meta.url)
const money = (n) =>
  n.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
const rupee = { text: '₹', font: 'Currency', bold: true }
const date = (value) => value.split('-').reverse().join('/')
const field = (value) => ({
  text: value || '—',
  wordBreak: /\S{14}/.test(value) ? 'break-all' : 'normal',
})
const grid = {
  hLineWidth: () => 0.65,
  vLineWidth: () => 0.65,
  paddingTop: () => 3,
  paddingBottom: () => 3,
}

function details(title, rows, bold = false) {
  return {
    stack: [
      { text: title, bold: true, decoration: 'underline', fontSize: 13, marginBottom: 7 },
      {
        table: {
          widths: [bold ? 94 : 87, 10, '*'],
          body: rows.map(([label, value]) => [{ text: label, bold }, ':', field(value)]),
        },
        layout: {
          hLineWidth: () => 0,
          vLineWidth: () => 0,
          paddingLeft: () => 0,
          paddingRight: () => 0,
          paddingTop: () => 1.5,
          paddingBottom: () => 1.5,
        },
      },
    ],
  }
}

function products(items, amounts) {
  const numeric = (width) => ({ width, elasticWidth: true })
  const number = (text) => ({ text, alignment: 'center', noWrap: true })
  const header = [
    'S.No.',
    'Description',
    'HSN Code',
    ['Rate (', rupee, ')'],
    'Qty',
    ['Amount (', rupee, ')'],
  ]
  return {
    margin: [0, 9, 0, 8],
    layout: grid,
    table: {
      headerRows: 1,
      widths: [28, '*', 65, numeric(69), numeric(30), numeric(79)],
      body: [
        header.map((text) => ({ text, bold: true, alignment: 'center' })),
        ...items.map((p, i) => [
          { text: String(i + 1), alignment: 'center' },
          {
            text: wrapIdentifiers(
              [
                productDescription(p),
                p.model && 'Model No.: ' + p.model,
                p.serial && 'Serial No.: ' + p.serial,
              ].filter(Boolean).join('\n') || '—',
              /(\S{10,})/u,
            ),
          },
          { text: p.hsn || '—', alignment: 'center', wordBreak: 'break-all' },
          number(money(Number(p.rate))),
          number(p.quantity),
          number(money(amounts[i] / 100)),
        ]),
      ],
    },
  }
}

function signature(d, company) {
  const ink = company ? d.authorizedInk : d.customerInk
  const at = ink && new Date(ink.signedAt)
  const timeZone = 'Asia/Kolkata'
  return {
    stack: [
      {
        text: company
          ? 'For iTech Smart Solutions India (P) Ltd.\nAuthorized Signature & Seal'
          : 'Customer Seal & Signature',
        alignment: company ? 'center' : 'left',
        bold: true,
        fontSize: 11,
        marginBottom: company ? 1 : 16,
      },
      ink ? mark(ink) : { text: ' ', marginTop: 94 },
      { ...field(company ? d.person : d.receiver), bold: true },
      {
        text: at
          ? 'Signed at: ' +
            at.toLocaleDateString('en-GB', { timeZone }) +
            ', ' +
            at.toLocaleTimeString('en-US', { timeZone, hour: '2-digit', minute: '2-digit' })
          : ' ',
        fontSize: 9,
      },
    ],
  }
}

export async function amcPdf(d) {
  const { amounts, subtotal, tax, total } = amcTotals(d.items)
  const title = 'Annual Maintenance Contract (AMC)'
  const [hour, min] = d.time.split(':')
  const clock = !d.time ? '' :
    String(Number(hour) % 12 || 12).padStart(2, '0') +
    ':' +
    min +
    (Number(hour) < 12 ? ' AM' : ' PM')
  const bytes = await renderReceipt({
    info: { title: title + ' ' + d.number },
    pageSize: 'A4',
    pageMargins: [45, 42, 45, 42],
    background: frame,
    defaultStyle: { font: 'Serif', fontSize: 10.6, color: 'black' },
    content: [
      {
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
              'GST No: 33AADCI7846L1Z7',
              'CIN: U72900TN2015PTC099158',
            ],
          },
        ],
        bold: true,
        columnGap: 39,
      },
      {
        text: title,
        alignment: 'center',
        bold: true,
        decoration: 'underline',
        fontSize: 17,
        margin: [0, 10, 0, 12],
      },
      {
        stack: [
          'Date: ' + date(d.date) + '     Time: ' + clock,
          field('Ticket Number: ' + d.ticketId),
          field('AMC Contract No: ' + d.number),
          ...(d.previous ? [field('Previous AMC No: ' + d.previous)] : []),
        ],
        alignment: 'right',
        bold: true,
        fontSize: 11,
        marginBottom: 11,
      },
      {
        columnGap: 36,
        columns: [
          details('Customer Details', [
            ['Name', d.customer.name],
            ['Address', d.address],
            ['Contact Number', d.customer.mobile?.replace(/^(\d{5})(\d{5})$/, '$1 $2')],
            ['Email', d.customer.email],
            ['GST No.', d.gst],
          ]),
          details(
            'AMC Details',
            [
              ['Contract Type', d.type],
              ['Category', d.category],
              ['AMC Period', period(d.start, d.expiry)],
              ['Start Date', date(d.start)],
              ['Expiry Date', date(d.expiry)],
            ],
            true,
          ),
        ],
      },
      {
        columns: [
          { width: '46%', text: 'Preventive Maintenance Visits: ' + d.visits },
          { width: '31%', text: 'Breakdown Calls: ' + d.breakdowns },
          { text: 'Total Calls: ' + (Number(d.visits) + Number(d.breakdowns)) },
        ],
        alignment: 'center',
        bold: true,
        fontSize: 11,
        marginTop: 8,
      },
      products(d.items, amounts),
      {
        unbreakable: true,
        columns: [
          {
            stack: [
              {
                text: 'Total Amount in Words',
                bold: true,
                fontSize: 12,
                decoration: 'underline',
                marginBottom: 5,
              },
              amountInWords(total)
                .replace(/Hundred (?!Rupees?\b|Paisa\b|Paise\b)/g, 'Hundred and ')
                .replace(/(Twenty|Thirty|Forty|Fifty|Sixty|Seventy|Eighty|Ninety) (One|Two|Three|Four|Five|Six|Seven|Eight|Nine)\b/g, '$1-$2'),
            ],
          },
          {
            width: 194,
            elasticWidth: true,
            layout: grid,
            table: {
              widths: [78, '*'],
              body: [
                ['Subtotal', subtotal],
                ['SGST (9%)', tax],
                ['CGST (9%)', tax],
                ['Grand Total', total],
              ].map(([label, value], i) => [
                { text: label, bold: i === 3 },
                {
                  text: [rupee, money(value / 100)],
                  alignment: 'right',
                  bold: i === 3,
                  noWrap: true,
                },
              ]),
            },
          },
        ],
        columnGap: 14,
      },
      {
        unbreakable: true,
        stack: [
          { columns: [signature(d, false), signature(d, true)], columnGap: 26, marginTop: 10 },
          {
            text: 'Please refer to the AMC Terms and Conditions on the following page.',
            alignment: 'center',
            fontSize: 9,
            marginTop: 8,
          },
        ],
      },
    ],
  })
  return appendTerms(bytes, termsFile)
}
