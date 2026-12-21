import { ticketAmountFields } from '../../shared/recordOptions.mjs'

export const serviceFields = [
  ['department', 'Department'],
  ['serviceCategory', 'Type'],
  ...ticketAmountFields,
]

export const productFields = [
  ['categoryName', 'Product Category'],
  ['product', 'Product Name'],
  ['quantity', 'Quantity'],
  ['serialNumbers', 'Serial Number'],
  ['problem', 'Product-specific Problem'],
  ['brand', 'Brand'],
  ['model', 'Model number'],
]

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
