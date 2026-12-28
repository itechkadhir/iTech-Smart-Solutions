import { useRef, useState } from 'react'
import { Eraser, Undo2 } from 'lucide-react'

function position(event) {
  const box = event.currentTarget.getBoundingClientRect()
  const scale = (value, max) => Math.round(Math.min(1, Math.max(0, value)) * max)
  return [
    scale((event.clientX - box.left) / box.width, 900),
    scale((event.clientY - box.top) / box.height, 300),
  ]
}

function line(canvas, start, end) {
  const ctx = canvas.getContext('2d')
  ctx.lineCap = 'round'
  ctx.lineWidth = 4
  ctx.beginPath()
  ctx.moveTo(...start)
  ctx.lineTo(...end)
  ctx.stroke()
}

// A fixed drawing surface scales with CSS. Resizing never resets the canvas bitmap.
export default function SignaturePad({ strokes, disabled, label = 'Customer signature' }) {
  const canvas = useRef(null)
  const drawing = useRef(null)
  const [count, setCount] = useState(0)

  function begin(event) {
    if (disabled || drawing.current || event.button !== 0) return
    event.currentTarget.setPointerCapture(event.pointerId)
    drawing.current = { id: event.pointerId, points: [position(event)] }
  }

  function draw(event) {
    const stroke = drawing.current
    if (!stroke || stroke.id !== event.pointerId) return
    const point = position(event)
    const last = stroke.points.at(-1)
    if (Math.hypot(last[0] - point[0], last[1] - point[1]) < 2) return
    line(canvas.current, last, point)
    stroke.points.push(point)
  }

  function finish(event) {
    const stroke = drawing.current
    if (!stroke || stroke.id !== event.pointerId) return
    drawing.current = null
    if (stroke.points.length < 2) return
    strokes.current.push(stroke.points)
    setCount(strokes.current.length)
  }

  function keep(length) {
    drawing.current = null
    strokes.current.length = length
    setCount(length)
    canvas.current.getContext('2d').clearRect(0, 0, 900, 300)
    for (const stroke of strokes.current) {
      stroke.slice(1).forEach((point, i) => line(canvas.current, stroke[i], point))
    }
  }

  return (
    <div>
      <strong>{label}</strong>
      <canvas
        ref={canvas}
        width="900"
        height="300"
        aria-label="Draw your signature here using a finger, mouse or stylus"
        onPointerDown={begin}
        onPointerMove={draw}
        onPointerUp={finish}
        onPointerCancel={finish}
        onLostPointerCapture={finish}
      />
      <div className="actions">
        <button type="button" disabled={!count || disabled} onClick={() => keep(count - 1)}>
          <Undo2 size={16} /> Undo
        </button>
        <button type="button" disabled={!count || disabled} onClick={() => keep(0)}>
          <Eraser size={16} /> Clear signature
        </button>
      </div>
    </div>
  )
}
