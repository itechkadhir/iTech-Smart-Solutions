import { productDescription } from '../../shared/recordOptions.mjs'
import {
  CalendarDays,
  CheckCircle2,
  CircleX,
  ClipboardCheck,
  Clock3,
  Coins,
  Download,
  FileText,
  MapPin,
  Package,
  Pencil,
  PenLine,
  Plus,
  Printer,
  RefreshCw,
  Wrench,
} from 'lucide-react'
import { amcTotals, period } from '../../shared/amc.mjs'
import { amcDate } from './AmcLookup.jsx'
import CustomerDialog from './CustomerDialog.jsx'
import { currency } from './reportAmounts.js'
import { useRead } from './useRecords.js'
import './AmcView.css'

const columns = [
  'Description',
  'Model number',
  'Serial number',
  'HSN code',
  'Qty',
  'Rate',
  'Amount',
]
const money = (paise) => (Number.isFinite(paise) ? currency.format(paise / 100) : '—')

function Field({ label, children }) {
  return (
    <div>
      <span>{label}</span>
      <strong>{children || '—'}</strong>
    </div>
  )
}

function Section({ icon: Icon, title, children }) {
  return (
    <section>
      <h3>
        <Icon size={19} />
        {title}
      </h3>
      <div>{children}</div>
    </section>
  )
}

function Products({ items, totals }) {
  return (
    <table>
      <thead>
        <tr>
          {columns.map((label) => (
            <th key={label}>{label}</th>
          ))}
        </tr>
      </thead>
      <tbody>
        {items.map((item, index) => (
          <tr key={index}>
            {[
              productDescription(item),
              item.model,
              item.serial,
              item.hsn,
              item.quantity,
              currency.format(Number(item.rate)),
              money(totals?.amounts[index]),
            ].map((value, i) => (
              <td key={columns[i]} data-label={columns[i]}>
                {value || '—'}
              </td>
            ))}
          </tr>
        ))}
      </tbody>
    </table>
  )
}

function Signature({ label, name, ink, manage, role }) {
  return (
    <Field label={label}>
      {name}
      <button onClick={() => manage(ink ? undefined : role)} title="Open contract and signatures">
        {ink ? (
          <>
            <CheckCircle2 size={16} /> Signed
          </>
        ) : (
          'Sign on Device'
        )}
      </button>
    </Field>
  )
}

function Summary({ data, path, open, row, profile }) {
  const contact = profile?.contact
  const d = data.contract
  const totals = amcTotals(d.items)
  const today = new Date(Date.now() + 330 * 60000).toISOString().slice(0, 10)
  const status = d.start > today ? 'Upcoming' : d.expiry < today ? 'Expired' : 'Active'
  const Icon = { Active: CheckCircle2, Upcoming: Clock3, Expired: CircleX }[status]
  const name = d.customer.name.trim() || 'Unnamed customer'
  const pdf = '/api' + path + '/pdf?revision=' + encodeURIComponent(data.revision)
  const manage = (role) => open('manage', row, role, profile)
  const time = !d.time ? '' : new Date((d.date || '2000-01-01') + 'T' + d.time).toLocaleTimeString('en-US', {
    hour: '2-digit',
    minute: '2-digit',
  })
  return (
    <>
      <div className="amc-banner">
        <span className="row-avatar" aria-hidden="true">
          {name
            .split(/\s+/)
            .slice(0, 2)
            .map((word) => word[0])
            .join('')
            .toUpperCase()}
        </span>
        <strong>{name}</strong>
        <button onClick={() => manage()} title="Manage contract and signatures">
          {d.number}
          <Pencil size={14} />
        </button>
        <span data-status={status}>
          <Icon size={16} />
          {status}
        </span>
      </div>
      <div className="amc-sheet">
        <Section icon={MapPin} title="Address details">
          <Field label="Contact person">{contact === undefined ? '—' : contact || name}</Field>
          <Field label="Contact number">
            {d.customer.mobile?.replace(/^(\d{5})(\d{5})$/, '$1 $2')}
          </Field>
          <Field label="Email ID">{d.customer.email}</Field>
          <Field label="Address">{d.address}</Field>
        </Section>
        <Section icon={FileText} title="AMC details">
          <Field label="AMC type">{d.type === 'Renewal' ? 'AMC Renewal' : d.type + ' AMC'}</Field>
          <Field label="Category">{d.category}</Field>
          <Field label="Contract date">{amcDate(d.date)}</Field>
          <Field label="Contract time">{time}</Field>
        </Section>
        <Section icon={CalendarDays} title="Contract period">
          <Field label="Start date">{amcDate(d.start)}</Field>
          <Field label="Expiry date">{amcDate(d.expiry)}</Field>
          <Field label="Duration">{period(d.start, d.expiry).toLowerCase()}</Field>
        </Section>
        <Section icon={Wrench} title="Service coverage">
          <Field label="Preventive visits">{d.visits}</Field>
          <Field label="Breakdown calls">{d.breakdowns}</Field>
          <Field label="Total calls">{String(Number(d.visits) + Number(d.breakdowns))}</Field>
        </Section>
        <Section icon={Package} title="Covered products">
          <Products items={d.items} totals={totals} />
        </Section>
        <Section icon={Coins} title="Amount details">
          <Field label="Subtotal">{money(totals?.subtotal)}</Field>
          <Field label="SGST (9%)">{money(totals?.tax)}</Field>
          <Field label="CGST (9%)">{money(totals?.tax)}</Field>
          <Field label="Grand total">
            <b>{money(totals?.total)}</b>
          </Field>
        </Section>
        <Section icon={PenLine} title="Signatures">
          <Signature
            role="customer"
            label="Customer signature"
            name={d.receiver}
            ink={d.customerInk}
            manage={manage}
          />
          <Signature
            role="authorized"
            label="Authorized signatory"
            name={d.person}
            ink={d.authorizedInk}
            manage={manage}
          />
          <a href="/api/amc-terms" target="_blank" rel="noopener noreferrer">
            <FileText size={18} />
            AMC Terms and Conditions
          </a>
        </Section>
      </div>
      <div className="amc-view-actions">
        <button className="secondary" onClick={() => window.open(pdf, '_blank', 'noopener')}>
          <Printer size={17} />
          Preview / Print
        </button>
        <button
          className="secondary"
          onClick={() => window.open(pdf + '&download=1', '_blank', 'noopener')}
        >
          <Download size={17} />
          Export PDF
        </button>
        <button className="secondary" onClick={() => open('AMC Renewal', row)}>
          <RefreshCw size={17} />
          Renew AMC
        </button>
        <button className="primary" onClick={() => open('Existing AMC', row)}>
          <Plus size={18} />
          Create service ticket
        </button>
      </div>
    </>
  )
}

export default function AmcView({ row, open, close }) {
  const path = '/tickets/' + encodeURIComponent(row.ticketId) + '/amc'
  const { data, error, retry } = useRead(path)
  // The ticket contact may differ from the person signing the contract.
  const lookup = useRead('/amc-lookup', { params: { number: row.contractNo } })
  return (
    <CustomerDialog title="View AMC" icon={ClipboardCheck} className="amc-view" onClose={close}>
      {data ? (
        <Summary {...{ data, path, open, row }} profile={lookup.data?.profile} />
      ) : error ? (
        <div role="alert">
          {error}
          <button onClick={retry}>Retry</button>
        </div>
      ) : (
        <p role="status">Opening AMC…</p>
      )}
    </CustomerDialog>
  )
}
