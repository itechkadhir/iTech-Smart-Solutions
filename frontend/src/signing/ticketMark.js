// Render only the strokes confirmed on this ticket. No scanned handwriting in the seal.
export function ticketMark({ strokes, sealed }) {
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = 600
  const ctx = canvas.getContext('2d')
  ctx.translate(300, 300)
  const points = strokes.flat()
  const xs = points.map(([x]) => x)
  const ys = points.map(([, y]) => y)
  const left = Math.min(...xs)
  const top = Math.min(...ys)
  const width = Math.max(...xs) - left
  const height = Math.max(...ys) - top
  const scale = Math.min((sealed ? 380 : 560) / width, (sealed ? 170 : 225) / height)
  ctx.lineWidth = 5
  ctx.lineCap = ctx.lineJoin = 'round'
  for (const line of strokes) {
    ctx.beginPath()
    for (const [x, y] of line) ctx.lineTo((x - left - width / 2) * scale, (y - top - height / 2) * scale)
    ctx.stroke()
  }
  if (sealed) {
    ctx.strokeStyle = ctx.fillStyle = '#211950'
    for (const radius of [291, 277, 211]) {
      ctx.beginPath()
      ctx.arc(0, 0, radius, 0, 2 * Math.PI)
      ctx.stroke()
    }
    ctx.font = 'bold 53px "Times New Roman", serif'
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    const letters = [...'★ iTech Smart Solutions India (P) Ltd. ']
    const step = 2 * Math.PI / letters.reduce((sum, char) => sum + ctx.measureText(char).width, 0)
    for (const char of letters) {
      const half = step * ctx.measureText(char).width / 2
      ctx.rotate(half)
      ctx.fillText(char, 0, -243)
      ctx.rotate(half)
    }
  }
  return canvas.toDataURL('image/png')
}
