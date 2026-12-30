import { productDescription } from '../shared/recordOptions.mjs'
import { readFileSync } from 'node:fs'
import { PDFDocument } from 'pdf-lib'
import { borderedTerms } from './termsPdf.js'
import { renderReceipt } from './signing/pdf.js'
import { check, digest } from './signing/validation.js'
import { frame, mark } from '../frontend/src/documentMarks.js'
export { frame, mark }
import { letterhead } from '../frontend/src/reportDefinition.js'

export const receiptTerms = new URL('./productReceiptTerms.pdf', import.meta.url)
export const receiptTermsHash = () => digest(readFileSync(receiptTerms)).toString('hex')
export const warrantyPdf = new URL('./warrantyTerms.pdf', import.meta.url)
const date = new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Kolkata' })
const time = new Intl.DateTimeFormat('en-US', { hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Kolkata' })

function rows(receipt) {
  const { customer, items, engineer, service } = receipt
  const phone = value => value?.replace(/^(\d{5})(\d{5})$/, '$1 $2')
  const lines = [
    [customer.type === 'Company' ? 'Company Name' : 'Customer Name', customer.name],
    ['Address', customer.address],
    ['Contact Person', customer.contact],
    ['Contact Number', phone(customer.mobile)],
    ['WhatsApp Number', phone(receipt.whatsapp)],
    ['Email ID', customer.email],
    ...items.flatMap((item, i) => [
      ['Service Product Description' + (items.length > 1 ? ' ' + (i + 1) : ''), productDescription(item)],
      ['Problem Reported By Customer', item.problem],
      ['Service Type', service],
      ['Serial Number', item.serial, true],
      ['Accessories Received', item.accessories, true],
      ['Physical Condition', item.condition],
    ]),
    ['Service Engineer Name', engineer],
  ]
  return lines.map(([label, value, bold = false]) => [
    label, ':', { text: value || '—', bold, wordBreak: /\S{25}/u.test(value) ? 'break-all' : 'normal' },
  ])
}

function signBlock(ink, engineer) {
  const heading = engineer ? ['For iTech Smart Solutions India (P) Ltd.,', 'Service Engineer Signature & Seal'] : ['Customer Name & Signature']
  const at = ink && new Date(ink.signedAt)
  return {
    stack: [
      { stack: heading, alignment: engineer ? 'center' : 'left', bold: true, fontSize: 11, marginBottom: engineer ? 4 : 19 },
      ...(ink ? [
        mark(ink),
        { text: ink.name, bold: true, wordBreak: 'break-all' },
        { text: 'Signed at: ' + date.format(at) + ', ' + time.format(at), fontSize: 9.5 },
      ] : [{ text: ' ', marginTop: 108 }]),
    ],
  }
}

export async function receiptPdf(receipt) {
  const exception = receipt.amcException
  if (exception) check(exception.termsHash === receiptTermsHash(), 'The original receipt terms are unavailable.', 409)
  const created = new Date(receipt.createdAt)
  const body = rows(receipt)
  const padding = exception || body.length > 14 ? 1 : 3
  const bytes = await renderReceipt({
    info: { title: 'Product Receipt ' + receipt.number },
    pageSize: 'A4', pageMargins: [45, 43, 45, 49], background: frame,
    defaultStyle: { font: 'Serif', fontSize: 11, color: 'black' },
    content: [
      { ...letterhead(), bold: true },
      { text: 'Product Receipt', alignment: 'center', bold: true, decoration: 'underline', fontSize: 17, margin: [0, 12, 0, 9] },
      { alignment: 'right', bold: true, marginBottom: 16, stack: [
        'Date: ' + date.format(created) + '     Time: ' + time.format(created),
        'Product Receipt No: ' + receipt.number,
        'Ticket Number: ' + receipt.ticketId,
      ] },
      { table: { widths: [180, 26, '*'], body }, layout: {
        hLineWidth: () => 0, vLineWidth: () => 0, paddingLeft: () => 0,
        paddingRight: () => 4, paddingTop: () => padding, paddingBottom: () => padding,
      } },
      { unbreakable: true, stack: [
        ...(exception ? [
          { text: exception.reference, bold: true, wordBreak: 'break-all', margin: [0, 10, 0, 2] },
          { text: exception.note, bold: true, fontSize: 10 },
          { text: exception.terms, fontSize: 10, marginTop: 2 },
        ] : []),
        { columns: [signBlock(receipt.customerInk, false), signBlock(receipt.engineerInk, true)], columnGap: 22, marginTop: exception ? 12 : 32 },
        { text: receipt.warrantyVersion ? '(Refer to the Warranty Product Terms and Conditions on the following page.)' :
          exception ? '(The following Product Receipt Service Terms are subject to the AMC coverage exceptions above.)' :
          '(Refer to the Product Receipt Service Terms and Conditions on the following page.)',
          alignment: 'center', fontSize: 9, marginTop: 18 },
      ] },
    ],
  })
  return appendTerms(bytes, receipt.warrantyVersion ? warrantyPdf : receiptTerms)
}

export async function appendTerms(bytes, termsFile, print = false) {
  const doc = await PDFDocument.load(bytes, { updateMetadata: false })
  const terms = await PDFDocument.load(await borderedTerms(termsFile))
  const pages = await doc.copyPages(terms, terms.getPageIndices())
  for (const page of pages) doc.addPage(page)
  if (print) doc.catalog.set(doc.context.obj('OpenAction'), doc.context.obj({ S: 'Named', N: 'Print' }))
  return Buffer.from(await doc.save({ useObjectStreams: !print }))
}
