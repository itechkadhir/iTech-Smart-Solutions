import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { FileText } from 'lucide-react'
import CustomerDialog from './CustomerDialog.jsx'
import AmcEdit from './AmcEdit.jsx'
import { nextPeriod } from './AmcLookup.jsx'
import { RenewalConfirmation } from './AmcRegistration.jsx'
import { request, useRead } from './useRecords.js'
import { useDiscardGuard } from './useDiscardGuard.js'
import { DeviceDialog } from './signing/DeviceReview.jsx'
import SignaturePad from './signing/SignaturePad.jsx'
import { ticketMark } from './signing/ticketMark.js'
import { currency } from './reportAmounts.js'
import './ServiceReport.css'

import { amcTotals, period, categories, renewalKey } from '../../shared/amc.mjs'
const roles = { customer: 'Customer', authorized: 'Authorized signatory' }
const dialog = { icon: FileText, className: 'service-report amc-contract' }
const blank = { brand: '', description: '', serial: '', quantity: '1', hsn: '', rate: '', model: '' }

function initialDraft({ contract: d, previousExpiry }) {
  if (d.number) return d
  const now = new Date(Date.now() + 330 * 60000).toISOString()
  return {
    ...d,
    ...(d.type === 'Renewal' && previousExpiry && !d.start && nextPeriod(previousExpiry)),
    date: now.slice(0, 10),
    time: now.slice(11, 16),
    items: d.items.length ? d.items : [blank],
  }
}

export default function AmcContract({ id, onClose, initialRole, initialSeal, onChanged, edit, profile }) {
  const path = '/tickets/' + encodeURIComponent(id) + '/amc'
  const { data, error, retry } = useRead(path)
  return createPortal(
    <div className="tickets" onCancel={(event) => event.stopPropagation()}>
      {data ? (
        <Editor initial={data} path={path} onClose={onClose} initialRole={initialRole} initialSeal={initialSeal} onChanged={onChanged} edit={edit} profile={profile} />
      ) : (
        <CustomerDialog {...dialog} title="AMC Contract" onClose={onClose}>
          <div className="report-editor">
            {error ? (
              <>
                <p role="alert">{error}</p>
                <button onClick={retry}>Retry</button>
              </>
            ) : (
              'Opening contract…'
            )}
          </div>
        </CustomerDialog>
      )}
    </div>,
    document.body,
  )
}

function Signing({ d, role, busy, error, pdf, close, submit, initialSeal }) {
  const [sealed, setSealed] = useState(initialSeal ?? false)
  const [consent, setConsent] = useState(false)
  const strokes = useRef([])
  const company = role === 'authorized'
  return (
    <DeviceDialog title={roles[role] + ' signature'} close={close}>
      <div className="engineer-pad">
        <strong>
          {d.number} · {company ? d.person : d.receiver}
        </strong>
        <a href={pdf} target="_blank" rel="noopener noreferrer">
          Review AMC contract and terms
        </a>
        <SignaturePad label={d.number} strokes={strokes} disabled={busy} />
        {company && (
          <label className="ticket-seal-choice">
            <input
              type="checkbox"
              disabled={busy}
              checked={sealed}
              onChange={(e) => setSealed(e.target.checked)}
            />
            Add company seal to this signature
          </label>
        )}
        <label className="ticket-seal-choice">
          <input
            type="checkbox"
            disabled={busy}
            checked={consent}
            onChange={(e) => setConsent(e.target.checked)}
          />
          I accept the AMC coverage, period, charges and terms and conditions.
        </label>
        {error && <p role="alert">{error}</p>}
        <div className="actions">
          <button disabled={busy} onClick={close}>
            Cancel
          </button>
          <button
            className="primary"
            disabled={!consent || busy}
            onClick={() =>
              submit({ action: 'sign', role, consent, sealed, strokes: strokes.current })
            }
          >
            Confirm signature
          </button>
        </div>
      </div>
    </DeviceDialog>
  )
}

function Editor({ initial, path, onClose, initialRole, initialSeal, onChanged, edit, profile }) {
  const [seal, setSeal] = useState(initialSeal ?? false)
  const [saved, setSaved] = useState(() => ({
    ...initial,
    contract: initialDraft(initial),
  }))
  const [d, setDetails] = useState(saved.contract)
  const [confirmed, setConfirmed] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [role, setRole] = useState('')
  const dirty = d !== saved.contract
  const { close } = useDiscardGuard(onClose, dirty)
  const locked = Boolean(saved.linked || d.authorizedInk || d.customerInk)
  const final = d.authorizedInk && d.customerInk
  const renewal = d.type === 'Renewal'
  const minStart =
    renewal && saved.previousExpiry ? nextPeriod(saved.previousExpiry).start : undefined
  const dateError =
    minStart && d.start && d.start < minStart
      ? 'Start the renewal after the previous expiry date.'
      : renewal && d.expiry && d.expiry < d.start
        ? 'Expiry cannot precede the start date.'
        : ''
  const validDates = !renewal || Boolean(d.start && d.expiry && !dateError)
  const message = (!locked && dateError) || error
  const needsConfirmation =
    renewal && (!saved.contract.confirmedAt || renewalKey(saved.contract) !== renewalKey(d))
  const ready = d.number && !busy && !dirty
  const signable = validDates && !needsConfirmation && !saved.linked
  const canSave =
    !busy && !locked && !dateError && (needsConfirmation ? confirmed : !d.number || dirty)
  // The contract dialog must enter the browser's modal stack before the signature pad.
  useEffect(() => {
    if (
      initialRole &&
      !dirty &&
      initial.revision === saved.revision &&
      signable &&
      !initial.contract[initialRole + 'Ink']
    )
      setRole(initialRole)
  }, [initialRole, initial, saved.revision, signable, dirty])
  const pdf = '/api' + path + '/pdf?revision=' + encodeURIComponent(saved.revision)
  const totals = amcTotals(d.items)
  const calls = [d.visits, d.breakdowns].every((v) => /^\d{1,5}$/.test(v))
    ? Number(d.visits) + Number(d.breakdowns)
    : '—'
  function setDraft(next) {
    if (confirmed && renewalKey(next) !== renewalKey(d)) setConfirmed(false)
    setDetails(next)
  }
  function save() {
    if (canSave) submit({ action: 'save', details: d, ...(needsConfirmation && { confirmed }) })
  }
  const confirmation = needsConfirmation && !locked && (
    <RenewalConfirmation
      confirmed={confirmed}
      setConfirmed={setConfirmed}
      disabled={busy || Boolean(dateError)}
    />
  )
  async function submit(change) {
    if (
      busy ||
      (change.action === 'clear' && !window.confirm('Clear this signature to edit the contract?'))
    )
      return
    setBusy(true)
    setError('')
    try {
      const result = await request(path, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...change, revision: saved.revision }),
      })
      setSaved(result)
      onChanged?.()
      setConfirmed(false)
      setDetails(result.contract)
      setRole('')
    } catch (reason) {
      setError(reason.message)
    } finally {
      setBusy(false)
    }
  }

  const signing = role && (
    <Signing
      initialSeal={seal}
      d={d}
      role={role}
      busy={busy}
      error={error}
      pdf={pdf}
      submit={submit}
      close={(event) => {
        if (busy) return event?.preventDefault()
        setRole('')
        setError('')
      }}
    />
  )

  if (edit && !locked && d.number) {
    return (
      <AmcEdit
        {...{ d, profile, setDraft, totals, calls, minStart, busy, canSave, close, seal, setSeal }}
        confirmation={confirmation}
        ready={ready && signable}
        error={!role && message}
        save={save}
        sign={(key) => {
          setError('')
          setRole(key)
        }}
      >
        {signing}
      </AmcEdit>
    )
  }

  function field(key, label, type = 'text', index) {
    const item = index === undefined ? d : d.items[index]
    const props = {
      value: item[key] ?? '',
        maxLength: key === 'brand' ? 255 : undefined,
      disabled: busy || locked,
      onChange: (event) => {
        const updated = { ...item, [key]: event.target.value }
        setDraft(
          index === undefined
            ? updated
            : { ...d, items: d.items.map((p, i) => (i === index ? updated : p)) },
        )
      },
    }
    return (
      <label className={type === 'area' ? 'report-wide' : ''}>
        {label}
        {type === 'area' ? (
          <textarea rows={2} {...props} />
        ) : (
          <input
            type={type}
            min={key === 'start' ? minStart : key === 'expiry' && renewal ? d.start : undefined}
            {...props}
            inputMode={key === 'rate' ? 'decimal' : key === 'quantity' ? 'numeric' : undefined}
          />
        )}
      </label>
    )
  }

  return (
    <CustomerDialog
      {...dialog}
      title="Annual Maintenance Contract (AMC)"
      saving={busy}
      onClose={close}
    >
      <div className="report-editor">
        <dl>
          <div>
            <dt>AMC contract no.</dt>
            <dd>{d.number || d.assigned || 'Assigned on save'}</dd>
          </div>
          <div>
            <dt>Ticket number</dt>
            <dd>{d.ticketId}</dd>
          </div>
          <div>
            <dt>Contract type</dt>
            <dd>{d.type}</dd>
          </div>
          {d.previous && (
            <div>
              <dt>Previous AMC no.</dt>
              <dd>{d.previous}</dd>
            </div>
          )}
        </dl>
        <h3>Customer details · {d.customer.name}</h3>
        <div className="report-grid">
          <div>Contact number · {d.customer.mobile}</div>
          <div>Email · {d.customer.email || '—'}</div>
          {field('address', 'Address', 'area')}
          {field('gst', 'GST number')}
          {field('receiver', 'Customer signatory')}
        </div>
        <h3>AMC details</h3>
        <div className="report-grid">
          {field('date', 'Contract date', 'date')}
          {field('time', 'Contract time', 'time')}
          <label>
            Category
            <select
              disabled={busy || locked}
              value={d.category}
              onChange={(e) => setDraft({ ...d, category: e.target.value })}
            >
              {categories.map((c) => (
                <option key={c}>{c}</option>
              ))}
            </select>
          </label>
          <strong>AMC period · {period(d.start, d.expiry) || '—'}</strong>
          {field('start', 'Start date', 'date')}
          {field('expiry', 'Expiry date', 'date')}
          {field('visits', 'Preventive maintenance visits')}
          {field('breakdowns', 'Breakdown calls')}
          <strong>Total calls · {calls}</strong>
          {field('person', 'Authorized signatory')}
        </div>
        {d.items.map((item, i) => (
          <section key={i}>
            <h3>Product {i + 1}</h3>
            <div className="report-grid">
              {field('brand', 'Brand Name', 'text', i)}
              {field('description', 'Description', 'area', i)}
              {field('model', 'Model number', 'text', i)}
              {field('serial', 'Serial number', 'text', i)}
              {field('hsn', 'HSN code', 'text', i)}
              {field('quantity', 'Quantity', 'text', i)}
              {field('rate', 'Rate (₹)', 'text', i)}
              <strong>Amount · {totals ? currency.format(totals.amounts[i] / 100) : '—'}</strong>
              {!locked && d.items.length > 1 && (
                <button
                  disabled={busy}
                  onClick={() => setDraft({ ...d, items: d.items.filter((_, j) => j !== i) })}
                >
                  Remove product {i + 1}
                </button>
              )}
              {!locked && i === d.items.length - 1 && i < 49 && (
                <button
                  disabled={busy}
                  onClick={() => setDraft({ ...d, items: [...d.items, blank] })}
                >
                  Add product
                </button>
              )}
            </div>
          </section>
        ))}
        {totals && (
          <div className="report-grid">
            <strong>Subtotal · {currency.format(totals.subtotal / 100)}</strong>
            <strong>SGST (9%) · {currency.format(totals.tax / 100)}</strong>
            <strong>CGST (9%) · {currency.format(totals.tax / 100)}</strong>
            <strong>Grand total · {currency.format(totals.total / 100)}</strong>
          </div>
        )}
        <h3>Signatures</h3>
        <a href="/api/amc-terms" target="_blank" rel="noopener noreferrer">
          AMC Terms and Conditions
        </a>
        {confirmation && (
          <div className="amc-registration">
            <div className="ticket-section">{confirmation}</div>
          </div>
        )}
        <p>
          {saved.linked
            ? 'Read only. Open the original ticket to manage this contract.'
            : final
              ? 'Both signatures saved. This contract is final.'
              : 'Save before signing. The second signature makes this contract final.'}
        </p>
        <div className="report-grid">
          {Object.entries(roles).map(([key, label]) => {
            const ink = d[key + 'Ink']
            return (
              <div key={key}>
                <strong>{label} signature</strong>
                {ink ? (
                  <>
                    <div>
                      <img width="112" src={ticketMark(ink)} alt={label + ' signature'} />
                    </div>
                    <div>
                      {new Date(ink.signedAt).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' })}
                    </div>
                    {!final && !saved.linked && (
                      <button
                        disabled={busy}
                        onClick={() => submit({ action: 'clear', role: key })}
                      >
                        Clear signature
                      </button>
                    )}
                  </>
                ) : saved.linked ? (
                  <p>Unsigned</p>
                ) : (
                  <div>
                    <button
                      className="secondary"
                      disabled={!ready || !signable}
                      onClick={() => {
                        setError('')
                        setRole(key)
                      }}
                    >
                      Sign on Device
                    </button>
                  </div>
                )}
              </div>
            )
          })}
        </div>
      </div>
      <div className="report-actions">
        {!role && message && <span role="alert">{message}</span>}
        <span role="status">
          {busy ? 'Please wait…' : dirty ? 'Unsaved changes' : d.number ? 'Saved' : ''}
        </span>
        <button disabled={!ready} onClick={() => window.open(pdf, '_blank', 'noopener')}>
          Preview / Print
        </button>
        <button
          disabled={!ready}
          onClick={() => window.open(pdf + '&download=1', '_blank', 'noopener')}
        >
          Export PDF
        </button>
        {!locked && (
          <button className="primary" disabled={!canSave} onClick={save}>
            Save contract
          </button>
        )}
      </div>
      {signing}
    </CustomerDialog>
  )
}
