import { lazy, Suspense, useState } from 'react'
import { sharing } from './sharing.js'

const SigningQR = lazy(() => import('./SigningQR.jsx'))

export default function ShareActions({ link, smtp, send, busy }) {
  const [qr, setQR] = useState(false)
  const [notice, setNotice] = useState('')
  const [fallback, setFallback] = useState('')
  const ios =
    /iPhone|iPad|iPod/.test(navigator.userAgent) ||
    (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)
  const { url, phone, whatsappUrl, smsUrl, sms } = sharing(link, ios)

  async function copy(value) {
    try {
      await navigator.clipboard.writeText(value)
      setFallback('')
      setNotice('Copied to clipboard.')
    } catch {
      setNotice('Select the text below to copy it manually.')
      setFallback(value)
    }
  }

  return (
    <>
      <div className="actions">
        {link.preview && (
          <button
            type="button"
            className="secondary"
            onClick={() => window.open(url, '_blank', 'noopener,noreferrer')}
          >
            Open local signing page
          </button>
        )}
        {!link.preview && (
          <>
            {phone && (
              <>
                <button
                  type="button"
                  className="secondary"
                  onClick={() => window.open(whatsappUrl, '_blank', 'noopener,noreferrer')}
                >
                  Share via WhatsApp
                </button>
                <button
                  type="button"
                  className="secondary"
                  onClick={() => location.assign(smsUrl)}
                >
                  Share via SMS
                </button>
              </>
            )}
            <button type="button" className="secondary" onClick={() => copy(sms)}>
              Copy Message
            </button>
            {smtp && link.ticket.email && (
              <button type="button" className="secondary" disabled={busy} onClick={send}>
                Send via Email
              </button>
            )}
            <button type="button" className="secondary" onClick={() => copy(url)}>
              Copy Signing Link
            </button>
            <button type="button" className="secondary" onClick={() => setQR(true)}>
              Generate QR Code
            </button>
          </>
        )}
      </div>
      {link.preview ? (
        <p>Local device only. Configure the HTTPS signing origin to share externally.</p>
      ) : (
        <>
          <p>
            {phone
              ? 'Press Send in WhatsApp or Messages. Carrier charges may apply.'
              : 'No valid customer mobile number. Copy the message to share manually.'}
          </p>
          {!smtp && (
            <p>Email unavailable. Configure SMTP on the server to send by email.</p>
          )}
          {smtp && !link.ticket.email && <p>No customer email address on this report.</p>}
        </>
      )}
      {notice && <p role="status">{notice}</p>}
      {fallback && (
        <textarea
          readOnly
          aria-label="Copy manually"
          value={fallback}
          onFocus={(e) => e.target.select()}
        />
      )}
      {qr && (
        <Suspense fallback={<p>Preparing QR code…</p>}>
          <div onCancel={(event) => event.stopPropagation()}>
            <SigningQR url={url} close={() => setQR(false)} />
          </div>
        </Suspense>
      )}
    </>
  )
}
