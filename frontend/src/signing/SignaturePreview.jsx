export default function SignaturePreview({ strokes, label = 'Temporary signature', children }) {
  return (
    <div className="signature-preview">
      <svg viewBox="0 0 900 300" role="img" aria-label={label}>
        {strokes.map((stroke, index) => (
          <polyline
            key={index}
            points={stroke.join(' ')}
            fill="none"
            stroke="currentColor"
            strokeWidth="4"
          />
        ))}
      </svg>
      <div>{children}</div>
    </div>
  )
}
