import { requestTypeLabel } from '../tickets.js'
import { ticketAmountFields } from '../../../shared/recordOptions.mjs'

export function ServiceTerms({ terms }) {
  return (
    <>
      <h2>Service Terms and Conditions</h2>
      <ol>
        {terms.map(({ title, description }) => (
          <li key={title}>
            <strong>{title}: </strong>
            {description}
          </li>
        ))}
      </ol>
    </>
  )
}

export function TicketSummary({ summary, historical = false }) {
  const rows = [
    ['Job number', summary.ticketId],
    ['Customer', summary.name],
    ['Request type', requestTypeLabel(summary.requestType)],
    ['Type', summary.serviceCategory],
    ...summary.products.map((line, index) => [
      'Product ' + (index + 1),
      [line.product + ' × ' + line.quantity, line.brand, line.model, line.problem]
        .filter(Boolean).join(' · '),
    ]),
    ['Problem or service needed', summary.issue],
    ['Requested date and time', summary.promisedAt && new Date(summary.promisedAt)
      .toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'long' })],
    ...ticketAmountFields.map(([key, label]) => [label, summary[key]]),
  ]
  return (
    <>
      {historical ? <p>Original acknowledgement for {summary.contact || summary.name || 'customer'}</p> : (
        <p>Hello {summary.contact || summary.name || 'there'}, please review your request.</p>
      )}
      <dl>
        {rows.filter(([, value]) => value).map(([label, value]) => (
          <div key={label}>
            <dt>{label}</dt>
            <dd>{value}</dd>
          </div>
        ))}
      </dl>
      <ServiceTerms terms={summary.terms} />
      {!historical && (
        <p>
          {summary.ticketId
            ? 'Your signature will be saved with this ticket'
            : 'If iTech creates this ticket, your signature will be saved with it'} and visible to staff who can view the ticket.
        </p>
      )}
    </>
  )
}
