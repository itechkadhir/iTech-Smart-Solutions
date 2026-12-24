import {
  money, quotationAmounts, quotationDate, quotationLine, quotationNumber,
} from '../../shared/reports/quotation.mjs'
import { company, reportText } from './reportDefinition.js'

const navy = '#243956'
const ink = '#202c3c'
const border = '#cbd3db'
const paper = '#f7f9fc'
const margin = 27
const width = 595.28 - 2 * margin

function rule(length, color = border, weight = 0.7) {
  return { canvas: [{ type: 'line', x1: 0, x2: length, y1: 0, y2: 0, lineWidth: weight, lineColor: color }] }
}

function printable(value) {
  return { text: reportText(value), wordBreak: /\S{16}/u.test(value) ? 'break-all' : 'normal' }
}

function label(text) {
  return { text, color: navy, bold: true, characterSpacing: 0.85, fontSize: 9 }
}

function field(title, value, size = 80) {
  return {
    columns: [
      { text: title, width: size, bold: true },
      value ? printable(value) : { ...rule(124), marginTop: 10 },
    ],
    marginTop: 4,
  }
}

function masthead() {
  return {
    columns: [
      {
        width: '*',
        stack: [
          { text: company.name, bold: true, fontSize: 16, color: navy },
          { ...rule(262, navy, 1.25), margin: [0, 5, 0, 7] },
          ...company.address,
          field('Phone', company.phone, 50),
          field('Email', company.email, 50),
          field('Website', company.website, 50),
          field('GSTIN', company.gstin, 50),
        ],
      },
      { image: 'logo', width: 175, marginTop: 19 },
    ],
  }
}

const grid = {
  hLineColor: () => border,
  vLineColor: () => border,
  hLineWidth: () => 0.55,
  vLineWidth: () => 0.55,
  paddingTop: () => 6,
  paddingBottom: () => 6,
}

function details(quote, number) {
  const customer = [
    label('QUOTE TO'),
    { ...printable(quote.name), marginTop: 9, fontSize: 11, bold: true },
  ]
  if (quote.address) customer.push({ ...printable(quote.address), marginTop: 5, lineHeight: 1.2 })
  if (quote.mobile) customer.push(field('Phone', quote.mobile, 42))
  if (quote.email) customer.push(field('Email', quote.email, 42))

  const sidebar = [
    {
      stack: [
        label('SUBJECT / REFERENCE'),
        field('Subject', quote.subject, 57),
        field('Reference', quote.reference, 57),
      ],
      margin: [11, 9, 11, 10],
    },
    {
      layout: 'noBorders',
      table: {
        widths: ['*'],
        body: [[{
          text: 'QUOTATION', bold: true, fontSize: 11, characterSpacing: 1,
          fillColor: '#083e32', color: 'white', margin: [11, 4, 0, 4],
        }]],
      },
    },
    {
      stack: [
        field('Quotation No.', number),
        field('Quotation Date', quotationDate(quote.created)),
        field('Valid Until', quote.validUntil && quotationDate(Date.parse(quote.validUntil))),
      ],
      margin: [11, 6, 11, 10],
    },
  ]
  return {
    margin: [0, 12, 0, 14],
    layout: {
      ...grid,
      paddingTop: () => 0,
      paddingBottom: () => 0,
      paddingLeft: () => 0,
      paddingRight: () => 0,
    },
    table: {
      widths: ['*', 12, '*'],
      body: [[
        { stack: customer, fillColor: paper, margin: [11, 9, 11, 9] },
        { text: '', border: [false, false, false, false] },
        { stack: sidebar, fillColor: paper },
      ]],
    },
  }
}

function amount(paise, rate) {
  const text = money(paise).replaceAll(',', ',\u200b')
  return { text: rate === undefined ? text : rate + '%\n' + text, alignment: 'right' }
}

function productRow(line, index) {
  const amounts = quotationLine(line)
  return [
    { text: String(index + 1), alignment: 'center' },
    { ...printable(line.name), bold: true },
    { text: String(line.quantity), wordBreak: 'break-all', alignment: 'right' },
    amount(amounts.price),
    amount(amounts.sgst, line.sgst),
    amount(amounts.cgst, line.cgst),
    amount(amounts.inclusive),
    { ...amount(amounts.total), bold: true },
  ]
}

function productTable(products) {
  const headers = ['#', 'DESCRIPTION', 'QTY', 'UNIT PRICE\n(INR)', 'SGST', 'CGST', 'UNIT INCL.\nTAX (INR)', 'AMOUNT\n(INR)']
  return {
    fontSize: 8.5,
    layout: grid,
    table: {
      headerRows: 1,
      keepWithHeaderRows: 1,
      dontBreakRows: true,
      widths: [16, '*', 27, 61, 49, 49, 64, 72],
      body: [
        headers.map((text, i) => ({
          text, alignment: i === 0 ? 'center' : i === 1 ? 'left' : 'right',
          bold: true, fillColor: navy, color: 'white', fontSize: 8,
        })),
        ...products.map(productRow),
      ],
    },
  }
}

function summary(totals) {
  const rows = [
    ['SUBTOTAL', totals.base], ['SGST', totals.sgst],
    ['CGST', totals.cgst], ['GRAND TOTAL (INR)', totals.total],
  ]
  return {
    unbreakable: true,
    stack: [
      {
        margin: [width - 259, 0, 0, 0],
        layout: { ...grid, paddingLeft: () => 7, paddingRight: () => 7 },
        table: {
          widths: ['*', 112],
          body: rows.map(([text, value], index) => {
            const total = index === rows.length - 1
            const style = {
              fillColor: total ? navy : paper, color: total ? 'white' : ink,
              fontSize: total ? 10 : 9, bold: total,
            }
            return [{ ...style, text, bold: true }, { ...style, ...amount(value) }]
          }),
        },
      },
      { text: 'Amount in Words: ' + totals.words, alignment: 'right', marginTop: 7, italics: true },
    ],
  }
}

function footer(number, page, pages) {
  const count = { text: number + '    ·    ' + page + ' / ' + pages, fontSize: 8, color: navy, alignment: 'right' }
  if (page !== pages) return { ...count, margin: [margin, 104, margin, 0] }
  const blank = title => ({
    stack: [label(title), ...[23, 19, 19].map(marginTop => ({ ...rule(158), marginTop }))],
  })
  return {
    margin: [margin, 8, margin, 0],
    stack: [
      rule(width, navy),
      {
        columns: [
          blank('TERMS & CONDITIONS'),
          blank('PAYMENT DETAILS'),
          {
            stack: [
              label('AUTHORIZED SIGNATURE'),
              { text: 'For ' + company.name, marginTop: 6, fontSize: 8.5 },
              { ...rule(158, navy), marginTop: 31 },
              { text: 'Name and designation', fontSize: 8, marginTop: 4 },
            ],
          },
        ],
        columnGap: 23, margin: [0, 10, 0, 11],
      },
      rule(width),
      { ...count, marginTop: 6 },
    ],
  }
}

export function quotationDefinition(quote, logo) {
  const number = quotationNumber(quote.id)
  return {
    info: { title: 'Quotation ' + number },
    pageSize: 'A4',
    pageMargins: [margin, 26, margin, 143],
    images: { logo },
    defaultStyle: { font: 'Roboto', fontSize: 9.5, color: ink },
    footer: (page, pages) => footer(number, page, pages),
    content: [
      masthead(),
      { ...rule(width), marginTop: 13 },
      details(quote, number),
      productTable(quote.products),
      summary(quotationAmounts(quote.products)),
    ],
  }
}
