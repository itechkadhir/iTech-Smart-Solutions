const borders = [[30, 2.25], [33, 0.8]]

// pdf-lib copies of the original terms use the same double rule as pdfmake.
export function frameTermsPage(page, black) {
  const { x, y, width, height } = page.getCropBox()
  for (const [inset, borderWidth] of borders) {
    page.drawRectangle({
      x: x + inset, y: y + inset,
      width: width - 2 * inset, height: height - 2 * inset,
      borderWidth, borderColor: black,
    })
  }
}

export function frame(page, { width, height }) {
  const border = (n, lineWidth) => ({
    type: 'rect',
    x: n,
    y: n,
    w: width - 2 * n,
    h: height - 2 * n,
    lineWidth,
    lineColor: 'black',
  })
  return [
    { canvas: borders.map(([inset, lineWidth]) => border(inset, lineWidth)) },
    {
      image: 'logo',
      width: 380,
      opacity: 0.085,
      absolutePosition: { x: (width - 380) / 2, y: height / 2 - 58 },
    },
  ]
}

// All SVG coordinates come from validated numeric strokes; names stay in text nodes.
export function signaturePaths(strokes, maxWidth, maxHeight, { color = 'black', rightEdge } = {}) {
  const points = strokes.flat()
  const xs = points.map(([x]) => x)
  const ys = points.map(([, y]) => y)
  const width = Math.max(...xs) - Math.min(...xs)
  const height = Math.max(...ys) - Math.min(...ys)
  const scale = Math.min(maxWidth / width, maxHeight / height)
  const centerX = rightEdge === undefined ? 80 : rightEdge - (width * scale) / 2
  const cx = Math.min(...xs) + width / 2
  const cy = Math.min(...ys) + height / 2
  return strokes
    .map((line) => {
      const coords = line
        .map(([x, y]) => [centerX + (x - cx) * scale, 54 + (y - cy) * scale].join(','))
        .join(' ')
      return (
        '<polyline points="' +
        coords +
        '" fill="none" stroke="' + color + '" stroke-width="1.1" stroke-linecap="round"/>'
      )
    })
    .join('')
}

export function companySeal() {
  let stamp = [52, 49.5, 37]
    .map(
      (radius) =>
        '<circle cx="80" cy="54" r="' + radius + '" stroke="#211950" fill="none" stroke-width="1"/>',
    )
    .join('')
  const letters = [...'• iTech Smart Solutions India (P) Ltd. ']
  stamp += letters
    .map(
      (char, i) =>
        '<text transform="rotate(' +
        (360 * i) / letters.length +
        ' 80 54)" x="80" y="14" text-anchor="middle" font-family="Serif" font-weight="bold" font-size="9" fill="#211950">' +
        char +
        '</text>',
    )
    .join('')
  return stamp
}

export function mark({ strokes, sealed }) {
  const ink = signaturePaths(strokes, sealed ? 64 : 136, sealed ? 30 : 44)
  const stamp = sealed ? companySeal() : ''
  return {
    alignment: sealed ? 'center' : 'left',
    svg: '<svg width="160" height="108" xmlns="http://www.w3.org/2000/svg">' + ink + stamp + '</svg>',
  }
}
