import { useMemo, useRef, useState } from 'react'
import { PenLine } from 'lucide-react'
import { request } from '../useRecords.js'
import { DeviceDialog } from './DeviceReview.jsx'
import SignaturePad from './SignaturePad.jsx'
import { ticketMark } from './ticketMark.js'

export default function TicketEngineer({ ticket }) {
  const [ink, setInk] = useState(ticket.engineerSignature)
  const [name, setName] = useState('')
  const [signing, setSigning] = useState(false)
  const [sealed, setSealed] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const strokes = useRef([])
  const preview = useMemo(() => ink && ticketMark(ink), [ink])

  function close() {
    if (busy) return
    strokes.current = []
    setSigning(false)
    setSealed(false)
    setError('')
  }

  async function save(action) {
    if (busy) return
    if (action === 'clear' && !window.confirm('Clear this ticket’s engineer signature and seal?')) return
    if (action === 'seal' && !window.confirm(ink.sealed ? 'Remove the company seal?' : 'Apply the company seal to this signature?')) return
    setBusy(true)
    setError('')
    try {
      const change = { action, revision: ink?.revision ?? null }
      if (action === 'sign') Object.assign(change, { name, sealed, strokes: strokes.current })
      if (action === 'seal') change.sealed = !ink.sealed
      const result = await request('/tickets/' + encodeURIComponent(ticket.id) + '/engineer-signature', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json', 'X-Record-Version': ticket.editVersion },
        body: JSON.stringify(change),
      })
      setInk(result.signature)
      setName('')
      close()
    } catch (reason) {
      setError(reason.message)
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="oc-engineer">
      <b><PenLine size={17} /> Service engineer signature</b>
      {ink ? (
        <>
          <img src={preview} alt={ink.sealed ? 'Engineer signature with company seal' : 'Engineer signature'} />
          <div>{ink.name}<br />{new Date(ink.signedAt).toLocaleString('en-IN')}</div>
          <button type="button" className="secondary" disabled={busy} onClick={() => save('seal')}>
            {ink.sealed ? 'Remove seal' : 'Add company seal'}
          </button>
          <button type="button" disabled={busy} onClick={() => save('clear')}>Clear signature</button>
        </>
      ) : (
        <button type="button" className="secondary" aria-haspopup="dialog" onClick={() => setSigning(true)}>Sign on Device</button>
      )}
      {!signing && error && <p role="alert">{error}</p>}
      {signing && (
        <DeviceDialog title="Service engineer signature" close={close}>
          <div className="engineer-pad">
            <label>Engineer name
              <input type="text" maxLength={120} value={name} disabled={busy} onChange={event => setName(event.target.value)} />
            </label>
            <SignaturePad label={ticket.id} strokes={strokes} disabled={busy} />
            <label className="ticket-seal-choice">
              <input type="checkbox" checked={sealed} disabled={busy} onChange={event => setSealed(event.target.checked)} />
              Add company seal to this signature
            </label>
            {error && <p role="alert">{error}</p>}
            <div className="actions">
              <button type="button" disabled={busy} onClick={close}>Cancel</button>
              <button type="button" className="primary" disabled={busy || !name.trim()} onClick={() => save('sign')}>
                {sealed ? 'Confirm signature and seal' : 'Confirm signature'}
              </button>
            </div>
          </div>
        </DeviceDialog>
      )}
    </div>
  )
}
