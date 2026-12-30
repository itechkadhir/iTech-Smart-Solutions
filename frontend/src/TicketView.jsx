import { useState } from 'react'
import ProductReceipt from './ProductReceipt.jsx'
import SavedProductReceipt from './SavedProductReceipt.jsx'
import { reportEditorPath, useRead } from './useRecords.js'
import SavedServiceReport from './SavedServiceReport.jsx'
import SavedDeliveryChallans from './SavedDeliveryChallans.jsx'
import DeliveryChallan from './DeliveryChallan.jsx'
import ProjectChallans from './ProjectChallans.jsx'
import AmcContract from './AmcContract.jsx'
import { LinkedQuotations } from './QuotationLinks.jsx'
import { Box, Check, CheckCircle2, ClipboardCheck, FileDown, FileText, MapPin, MessageSquareMore, ShieldCheck, Undo2 } from 'lucide-react'
import TicketApproval from './signing/TicketApproval.jsx'
import TicketEngineer from './signing/TicketEngineer.jsx'
import { amountFields } from './TicketFields.jsx'
import './TicketView.css'

const date = new Intl.DateTimeFormat('en-GB', { day: '2-digit', month: 'short', year: 'numeric' })
const time = new Intl.DateTimeFormat('en-US', { hour: '2-digit', minute: '2-digit' })
const money = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR' })

function timestamp(value) {
  const instant = new Date(value)
  return date.format(instant) + ', ' + time.format(instant)
}

function Field({ label, children }) {
  return <div><span>{label}</span><strong>{children == null || children === '' ? '—' : children}</strong></div>
}

function Status({ ticket, onUpdate }) {
  const [saving, setSaving] = useState(false)
  const completed = ticket.status === 'Completed'
  async function change(status) {
    if (saving || status === ticket.status) return
    setSaving(true)
    try {
      await onUpdate(ticket.id, { status, editVersion: ticket.editVersion })
    } finally {
      setSaving(false)
    }
  }
  return (
    <div className="oc-row oc-status" role="group" aria-label={'Status for ' + ticket.id}>
      <b><CheckCircle2 />Update Status</b>
      <button type="button" aria-pressed={ticket.status === 'Pending'} disabled={saving}
        onClick={() => change('Pending')}><Check />Pending</button>
      <button type="button" aria-pressed={completed} disabled={saving}
        onClick={() => change('Completed')}><CheckCircle2 />Completed</button>
      <button type="button" disabled={saving || !completed} onClick={() => change('Pending')}
        title="Return a completed job to Pending"><Undo2 />Job Reopen</button>
    </div>
  )
}

function calendarDate(value) {
  if (!value) return null
  const day = new Date(value.slice(0, 10) + 'T00:00:00')
  return Number.isNaN(day.getTime()) ? value : date.format(day)
}

function ServiceDetails({ ticket, kind }) {
  if (kind === 'Warranty') {
    return (
      <div className="oc-row oc-warranty">
        <b><ShieldCheck />Warranty details</b>
        <Field label="Invoice date">{calendarDate(ticket.invoiceDate)}</Field>
        <Field label="Invoice number">{ticket.invoiceNumber}</Field>
      </div>
    )
  }
  if (kind !== 'AMC') return null
  const renewal = ticket.amcType === 'AMC Renewal'
  return (
    <div className="oc-row oc-amc">
      <b><ClipboardCheck />AMC details</b>
      <Field label="AMC type">{ticket.amcType}</Field>
      <Field label={renewal ? 'Previous AMC number' : 'AMC number'}>{ticket.amcNumber}</Field>
      <Field label={renewal ? 'Previous expiry date' : 'Expiry date'}>{calendarDate(ticket.amcExpiry)}</Field>
      {renewal && ticket.amc?.number && <>
        <b>Renewal</b>
        <Field label="Renewal AMC number">{ticket.amc.number}</Field>
        <Field label="Start date">{calendarDate(ticket.amc.start)}</Field>
        <Field label="Expiry date">{calendarDate(ticket.amc.expiry)}</Field>
      </>}
    </div>
  )
}

function SavedProduct({ product, index, count, kind }) {
  return (
    <>
      <div className="oc-row oc-serials">
        <b><Box />Product details{count > 1 && ' · ' + (index + 1)}</b>
        <Field label="Brand">{product.brand}</Field>
        <Field label="Product name">{product.product}</Field>
        <Field label="Model number">{product.model}</Field>
        <Field label="Serial number">{product.serials?.join(', ')}</Field>
      </div>
      {(product.problem || product.quantity > 1 || kind !== 'Warranty') && (
        <div className="oc-row oc-extra">
          <Field label="Quantity">{product.quantity}</Field>
          {product.problem && <Field label={kind === 'Sales' ? 'Product Specification' : 'Product-specific problem'}>{product.problem}</Field>}
        </div>
      )}
    </>
  )
}

export default function TicketView({ kind, ticket, products, approval, onUpdate, onReport, onQuote, onAmcChanged, children }) {
  const [quoteRevision, setQuoteRevision] = useState(0)
  const newQuote = () => onQuote(ticket, () => setQuoteRevision(n => n + 1))
  const [receiptOpen, setReceiptOpen] = useState(false)
  const [serviceRevision, setServiceRevision] = useState(0)
  const refreshServiceDocuments = () => setServiceRevision(n => n + 1)
  const [challanOpen, setChallanOpen] = useState(false)
  const [amcOpen, setAmcOpen] = useState(false)
  const commercial = kind === 'Sales' || kind === 'Project'
  const report = useRead(reportEditorPath(ticket.id), { enabled: kind !== 'Sales', revision: serviceRevision })
  const projectReport = kind === 'Project' && report.data?.report?.serviceType === 'Project' &&
    Boolean(report.data.report.acceptedQuote)
  const reportButton = (
    <button type="button" aria-haspopup="dialog" onClick={() => onReport(ticket, refreshServiceDocuments)}>
      <FileText />Service Report
    </button>
  )
  const onCall = kind === 'On-Call Service'
  const showAmounts = onCall || amountFields.some(([key]) => ticket[key] != null && ticket[key] !== '')
  const requested = ticket.promisedAt && new Date(ticket.promisedAt)
  return (
    <div className="oc-view">
      <div className="oc-row oc-dates">
        <Field label="Call received">{timestamp(ticket.date)}</Field>
        <Field label="Department">{ticket.department}</Field>
        <Field label="Requested date">{requested && date.format(requested)}</Field>
        <Field label="Requested time">{requested && time.format(requested)}</Field>
      </div>
      <div className="oc-row oc-address">
        <b><MapPin />Address details</b>
        <Field label="Contact number">{ticket.mobile?.replace(/^(\d{5})(\d{5})$/, '$1 $2')}</Field>
        <Field label="Email ID">{ticket.email}</Field>
        <Field label="Address">{ticket.address}</Field>
        {ticket.contact && ticket.contact !== ticket.name && <Field label="Contact person">{ticket.contact}</Field>}
      </div>
      <ServiceDetails ticket={ticket} kind={kind} />
      {!onCall && (kind === 'Warranty' || ticket.products?.length || ticket.product || ticket.brand || ticket.model) ?
        products.map((product, index) => (
          <SavedProduct key={product.id ?? index} product={product} count={products.length} index={index} kind={kind} />
        )) : null}
      {onCall && products.map((product, index) => (
        <div className="oc-row oc-product" key={product.id ?? index}>
          <b><Box />Product details{products.length > 1 && ' · ' + (index + 1)}</b>
          <Field label="Brand Name">{product.brand}</Field>
          <Field label="Product">{product.product}</Field>
          <Field label="Model Number">{product.model}</Field>
          <Field label="Product Specification">{product.problem}</Field>
          <Field label="Quantity">{product.quantity}</Field>
        </div>
      ))}
      <div className={commercial ? "oc-row oc-problem oc-requirement" : "oc-row oc-problem"}>
        <b><MessageSquareMore />{commercial ? 'Customer Requirement' : 'Problem Reported By Customer'}</b>
        <strong>{ticket.issue || '—'}</strong>
      </div>
      <TicketApproval ticket={ticket} {...approval} timestamp={timestamp}>
        {showAmounts && amountFields.map(([key, label]) => (
          <Field key={key} label={label}>{ticket[key] == null || ticket[key] === '' ? '—' : money.format(ticket[key])}</Field>
        ))}
      </TicketApproval>
      {!commercial && ticket.engineerSignature !== undefined && <TicketEngineer ticket={ticket} />}
      <Status ticket={ticket} onUpdate={onUpdate} />
      {ticket.feedback && <div className="saved-feedback"><strong>Customer feedback</strong><p>{ticket.feedback}</p></div>}
      <div className={commercial && !projectReport ? 'oc-row oc-docs oc-commercial' : 'oc-row oc-docs'}>
        <b><FileText />Documents</b>
        {kind === 'AMC' && <button type="button" aria-haspopup="dialog" onClick={() => setAmcOpen(true)}><FileText />AMC Contract</button>}
        {!commercial && reportButton}
        {!commercial && <button type="button" aria-haspopup="dialog" onClick={() => setReceiptOpen(true)}><FileDown />Product Receipt</button>}
        <button type="button" aria-haspopup="dialog" onClick={newQuote}><FileText />Quotation</button>
        {projectReport && reportButton}
        <button type="button" aria-haspopup="dialog"
          onClick={() => setChallanOpen(true)}><FileText />Delivery Challan</button>
      </div>
      {kind !== 'Sales' && <SavedServiceReport ticket={ticket} source={report} key={'report-' + serviceRevision} />}
      {!commercial && !receiptOpen && <SavedProductReceipt ticketId={ticket.id} key={'receipt-' + serviceRevision} />}
      {!challanOpen && <SavedDeliveryChallans ticketId={ticket.id} />}
      <LinkedQuotations key={quoteRevision} ticketId={ticket.id} onResponded={report.refresh} />
      {receiptOpen && <ProductReceipt id={ticket.id} onClose={() => setReceiptOpen(false)} />}
      {amcOpen && <AmcContract id={ticket.id} onChanged={() => setAmcOpen('changed')} onClose={() => {
        setAmcOpen(false)
        if (amcOpen === 'changed') onAmcChanged()
      }} />}
      {challanOpen && (kind === 'Project'
        ? <ProjectChallans id={ticket.id} onClose={() => setChallanOpen(false)} />
        : <DeliveryChallan id={ticket.id} onClose={() => setChallanOpen(false)} />)}
      {children}
    </div>
  )
}
