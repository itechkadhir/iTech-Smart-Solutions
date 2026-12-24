import { ticketAmountFields } from '../../shared/recordOptions.mjs'

export const serviceFields = [
  ['department', 'Department'],
  ['serviceCategory', 'Type'],
  ...ticketAmountFields,
]

const productFields = [
  ['product', 'Product Name'],
  ['quantity', 'Quantity'],
  ['serialNumbers', 'Serial Number'],
  ['problem', 'Product-specific Problem'],
  ['brand', 'Brand'],
  ['model', 'Model number'],
]

const salesFields = productFields.map(([key, label]) => [
  key, key === 'problem' ? 'Product specification' : label,
])

export function ticketProductFields(requestType) {
  return requestType === 'Product sales' ? salesFields : productFields
}

export const contactFields = [
  ['contact', 'Contact person'],
  ['mobile', 'Mobile number'],
  ['email', 'Email'],
  ['address', 'Address details'],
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
