import { allowsTicketApproval, ticketAmountFields } from '../../shared/recordOptions.mjs'
import { currency } from './reportAmounts.js'
import {
  heading, letterhead, money, pageFrame, reportText, signatureInk, termsPage,
} from './reportDefinition.js'
import { requestTypeLabel, ticketStatusLabel, visibleServiceType, visibleTicketIssue } from './tickets.js'
import { displayTerms } from './serviceTerms.js'

const dateFormat = new Intl.DateTimeFormat('en-IN', {
  dateStyle: 'medium', timeStyle: 'short',
})

function field(label, value) {
  if (value == null || value === '') return []
  return [{
    columns: [
      { text: label, width: 148, bold: true },
      {
        text: Array.isArray(value) ? value : reportText(String(value)),
        wordBreak: /\S{22}/u.test(value) ? 'break-all' : 'normal',
      },
    ],
    columnGap: 10,
    marginBottom: 4,
  }]
}

function requestDetails(record, ticket = record) {
  const products = record.products ?? (record.product || record.brand || record.model ? [record] : [])
  return [
    ...field('Request type', requestTypeLabel(record.requestType)),
    ...field('Type', visibleServiceType(record)),
    ...field('Requested date and time', record.promisedAt && dateFormat.format(new Date(record.promisedAt))),
    ...field('Problem or service needed', visibleTicketIssue(record, ticket)),
    ...products.flatMap((line, index) => [
      ...field('Product ' + (index + 1), [
        line.product, line.brand, line.model,
        line.quantity && 'Qty ' + line.quantity,
      ].filter(Boolean).join(' · ')),
      ...field('Serial Number', record.requestType === 'Warranty' ? line.serials?.join(', ') : null),
      ...field(
        record.requestType === 'Product sales' ? 'Product specification' : 'Product-specific problem',
        line.problem,
      ),
    ]),
    ...ticketAmountFields.flatMap(([key, label]) => {
      const value = record[key]
      if (value == null || value === '') return []
      return field(label.replace(' (₹)', ''), money(currency.format(value)))
    }),
  ]
}

function customerSignature(strokes) {
  return {
    unbreakable: true,
    marginTop: 15,
    columns: [
      { text: 'Customer signature', bold: true, width: 158 },
      strokes ? signatureInk(strokes) : {
        canvas: [{ type: 'line', x1: 0, x2: 190, y1: 40, y2: 40, lineWidth: 0.6 }],
      },
    ],
  }
}

export function ticketDefinition(ticket, signature, logo) {
  // A signature belongs to the reviewed snapshot, never to later ticket edits.
  const original = signature && ticket.originalSummary
  const approval = signature ? 'Approved' : 'Not approved'
  return {
    info: { title: 'Ticket ' + ticket.id },
    pageSize: 'A4',
    pageMargins: [43, 42, 43, 62],
    images: { logo },
    defaultStyle: { font: 'Serif', fontSize: 10, lineHeight: 1.15 },
    background: pageFrame,
    footer: (page, pages) => ({
      columns: [
        { text: reportText('Job number: ' + ticket.id), wordBreak: 'break-all' },
        { text: page + ' / ' + pages, alignment: 'right', width: 65 },
      ],
      margin: [43, 6, 43, 0],
      fontSize: 8,
    }),
    content: [
      { ...letterhead(), bold: true },
      heading('Ticket details'),
      ...field('Job number', ticket.id),
      ...field('Request received', dateFormat.format(new Date(ticket.date))),
      ...field('Customer name', ticket.name),
      ...field('Customer type', ticket.type),
      ...field('Contact person', ticket.contact),
      ...field('Mobile number', ticket.mobile),
      ...field('Email', ticket.email),
      ...field('GST number', ticket.type === 'Company' ? ticket.gst : null),
      ...field('Address details', ticket.address),
      { ...heading('Request details'), marginTop: 12 },
      ...field('Department', ticket.department),
      ...field('Priority', ticket.priority),
      ...field('Status', ticketStatusLabel(ticket.status)),
      ...requestDetails(ticket),
      ...(signature || allowsTicketApproval(ticket.requestType) ? field('Customer acknowledgement', approval) : []),
      ...(original ? [
        { ...heading('Original ticket acknowledgement'), pageBreak: 'before' },
        ...field('Job number', original.ticketId || ticket.id),
        ...field('Customer name', original.name),
        ...field('Contact person', original.contact),
        ...requestDetails(original, ticket),
      ] : []),
      customerSignature(original ? signature : null),
      termsPage(displayTerms(original?.terms)),
    ],
  }
}
