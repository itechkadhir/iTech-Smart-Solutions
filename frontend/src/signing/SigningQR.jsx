import { useRef } from 'react'
import { QrCode } from 'lucide-react'
import { QRCodeCanvas } from 'qrcode.react'
import CustomerDialog from '../CustomerDialog.jsx'

export default function SigningQR({ url, close }) {
  const canvas = useRef(null)

  function download() {
    const anchor = document.createElement('a')
    anchor.download = 'iTech-signing-QR.png'
    anchor.href = canvas.current.toDataURL('image/png')
    anchor.click()
  }

  return (
    <CustomerDialog
      title="Signing QR Code"
      icon={QrCode}
      onClose={close}
      className="signing-qr"
    >
      <div>
        <QRCodeCanvas ref={canvas} size={600} level="M" marginSize={4} value={url} />
        <button type="button" className="primary" onClick={download}>
          Download QR Code
        </button>
      </div>
    </CustomerDialog>
  )
}
