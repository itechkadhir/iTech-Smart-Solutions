import { allowsTicketApproval, ticketAmountFields } from '../../shared/recordOptions.mjs'
import { currency } from './reportAmounts.js'
import {
  heading, letterhead, money, pageFrame, reportText, signatureInk,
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

function requestDetails(record, ticket = record, show = field) {
  const products = record.products ?? (record.product || record.brand || record.model ? [record] : [])
  return [
    ...show('Request type', requestTypeLabel(record.requestType)),
    ...show('Type', visibleServiceType(record)),
    ...show('Requested date and time', record.promisedAt && dateFormat.format(new Date(record.promisedAt))),
    ...show('Problem or service needed', visibleTicketIssue(record, ticket)),
    ...products.flatMap((line, index) => [
      ...show('Product ' + (index + 1), [
        line.product, line.brand, line.model,
        line.quantity && 'Qty ' + line.quantity,
      ].filter(Boolean).join(' · ')),
      ...show('Serial Number', record.requestType === 'Warranty' ? line.serials?.join(', ') : null, index),
      ...show(
        record.requestType === 'Product sales' ? 'Product specification' : 'Product-specific problem',
        line.problem, index,
      ),
    ]),
    ...ticketAmountFields.flatMap(([key, label]) => {
      const value = record[key]
      if (value == null || value === '') return []
      return show(label.replace(' (₹)', ''), money(currency.format(value)))
    }),
  ]
}

// Compare the displayed values so equivalent dates and currency formats match.
// Product-specific fields need their position because several rows share a label.
function originalDifferences(original, ticket) {
  const current = new Map()
  function key(label, index) {
    return index == null ? label : label + ' ' + (index + 1)
  }
  requestDetails(ticket, ticket, (label, value, index) => {
    current.set(key(label, index), value)
    return []
  })
  function changed(label, value, index) {
    const id = key(label, index)
    if (JSON.stringify(current.get(id)) === JSON.stringify(value)) return []
    return field(index == null ? label : 'Product ' + (index + 1) + ' · ' + label, value)
  }
  return [
    ...field('Job number', original.ticketId === ticket.id ? null : original.ticketId),
    ...field('Customer name', original.name === ticket.name ? null : original.name),
    ...field('Contact person', original.contact === ticket.contact ? null : original.contact),
    ...requestDetails(original, ticket, changed),
  ]
}

function signedDetails(original, signature, details) {
  const terms = original.terms?.length ? displayTerms(original.terms) : []
  return [
    ...(details.length ? [
      { ...heading('Original values at signing'), margin: [0, 8, 0, 5] },
      ...details.map(item => ({ ...item, fontSize: 9, marginBottom: 2 })),
    ] : []),
    {
      unbreakable: true,
      marginTop: 10,
      columns: [
        { text: 'Customer signature', bold: true, width: 158 },
        signatureInk(signature),
      ],
    },
    ...(terms.length ? [{
      pageBreak: 'before',
      stack: [
        heading('Service Terms and Conditions'),
        {
          ol: terms.map(({ title, description }) => ({
            text: [{ text: title + ': ', bold: true }, description],
            margin: [2, 0, 0, 6],
          })),
          marginLeft: 12,
          fontSize: 9.5,
          lineHeight: 1,
        },
      ],
    }] : []),
  ]
}

export function ticketDefinition(ticket, signature, logo) {
  // A signature belongs to the reviewed snapshot, never to later ticket edits.
  const signed = signature?.some(stroke => stroke.length)
  const original = signed && ticket.originalSummary
  const changes = original ? originalDifferences(original, ticket) : []
  const approval = changes.length ? 'Approved before edits' : signed ? 'Approved' : 'Not approved'
  return {
    info: { title: 'Ticket ' + ticket.id },
    pageSize: 'A4',
    pageMargins: [43, 42, 43, 62],
    images: { logo },
    defaultStyle: { font: 'Serif', fontSize: 10, lineHeight: 1.15 },
    background: pageFrame,
    footer: (page, pages) => ({
      text: page + ' / ' + pages,
      alignment: 'right',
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
      ...(signed || allowsTicketApproval(ticket.requestType) ? field('Customer acknowledgement', approval) : []),
      ...(original ? signedDetails(original, signature, changes) : []),
    ],
  }
}

// Keep long requests and signed snapshots intact. Only extend the paper when
// the signature would spill over or the appendix would need a third page.
export async function renderTicketPdf(ticket, signature, logo, render) {
  let height = 841.89
  for (;;) {
    const definition = ticketDefinition(ticket, signature, logo)
    if (height > 841.89) definition.pageSize = { width: 595.28, height }
    const hasAppendix = definition.content.some(item => item.pageBreak === 'before')
    const limit = hasAppendix ? 2 : 1
    const footer = definition.footer
    let pages = 0
    definition.footer = (page, count) => {
      pages = count
      return footer(page, count)
    }
    const pdf = await render(definition)
    await pdf.getStream()
    if (pages <= limit || height >= 14400) return pdf
    await pdf.getBuffer()
    height = Math.min(14400, Math.ceil(height * 1.25))
  }
}
