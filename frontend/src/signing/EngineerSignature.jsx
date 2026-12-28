import { useRef, useState } from 'react'
import { DeviceDialog } from './DeviceReview.jsx'
import SignaturePad from './SignaturePad.jsx'
import SignaturePreview from './SignaturePreview.jsx'

export default function EngineerSignature({ report, ink, onSign, busy, valid }) {
  const name = (report.engineer === 'other' ? report.otherEngineer : report.engineer)?.trim()
  const strokes = useRef([])
  const [error, setError] = useState('')
  const [signing, setSigning] = useState(false)
  const [sealed, setSealed] = useState(false)

  function clear() {
    strokes.current = []
    setError('')
    setSigning(false)
    setSealed(false)
  }

  async function save(input) {
    try {
      await onSign('engineer', input)
      clear()
    } catch (reason) {
      setError(reason.message)
    }
  }

  function confirm() {
    const lines = strokes.current
    if (lines.length > 100 || lines.reduce((sum, line) => sum + line.length, 0) > 6000) {
      return setError('Signature too complex. Clear and try again.')
    }
    if (!lines.some(line => line.some(([x, y]) => Math.hypot(x - line[0][0], y - line[0][1]) >= 10))) {
      return setError('Draw the service engineer’s signature before confirming.')
    }
    return save({ strokes: lines, sealed })
  }

  return (
    <details className="engineer-signature">
      <summary>Service Engineer E-Signature {ink && <span>Signed</span>}</summary>
      <p>Confirming saves the report and signature. Edited reports need a new signature.</p>
      {!name && <p>Enter the service engineer’s name before signing.</p>}
      {ink && (
        <SignaturePreview strokes={ink.strokes} label="Service engineer signature">
          <strong>{ink.name}</strong>
          <p>{ink.signedAt}</p>
          {ink.sealed && <p>Company seal included in PDF</p>}
        </SignaturePreview>
      )}
      <div className="actions">
        {ink
          ? <button type="button" className="secondary" disabled={busy} onClick={() => save(null)}>Clear signature</button>
          : <button type="button" className="primary" disabled={busy || !name || !valid} onClick={() => setSigning(true)}>Sign on Device</button>}
      </div>
      {!signing && error && <p role="alert">{error}</p>}
      {signing && (
        <DeviceDialog title="Service Engineer E-Signature" close={clear}>
          <div className="engineer-pad">
            <SignaturePad strokes={strokes} disabled={busy} label={name} />
            <label className="ticket-seal-choice">
              <input type="checkbox" checked={sealed} disabled={busy} onChange={event => setSealed(event.target.checked)} />
              Add company seal to this signature
            </label>
            {error && <p role="alert">{error}</p>}
            <div className="actions">
              <button type="button" className="secondary" onClick={clear}>Cancel</button>
              <button type="button" className="primary" disabled={busy} onClick={confirm}>Confirm signature</button>
            </div>
          </div>
        </DeviceDialog>
      )}
    </details>
  )
}
