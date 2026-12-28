import { ticketAmountFields } from '../../shared/recordOptions.mjs'

export const amountFields = ticketAmountFields.map(([key, label]) => [key, label.replace(' (₹)', '')])

const productFields = [
  ['product', 'Product name'],
  ['brand', 'Brand'],
  ['model', 'Model number'],
  ['quantity', 'Quantity'],
  ['serialNumbers', 'Serial number'],
  ['problem', 'Product-specific problem'],
]

const salesFields = productFields.map(([key, label]) =>
  [key, key === 'problem' ? 'Product Specification' : label],
)

export function ticketProductFields(type) {
  return type === 'Sales' ? salesFields : productFields
}

export const contactFields = [
  ['contact', 'Contact person'],
  ['mobile', 'Mobile number'],
  ['email', 'Email'],
  ['address', 'Address'],
]

export function TicketFields({ ticket, fields, title }) {
  const available = fields.filter(([key]) => ticket[key])
  if (!available.length) return null

  return (
    <>
      {title && <h3>{title}</h3>}
      <dl>
        {available.map(([key, label]) => (
          <div
            key={key}
            data-field={key}
          >
            <dt>{label}</dt>
            <dd>{ticket[key]}</dd>
          </div>
        ))}
      </dl>
    </>
  )
}
