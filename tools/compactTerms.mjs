import { createHash } from 'node:crypto'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { getDocument } from '../frontend/node_modules/pdfjs-dist/legacy/build/pdf.mjs'
import { quotationColors } from '../frontend/src/quotationDefinition.js'

const { PDFDocument, StandardFonts, rgb } = createRequire(
  new URL('../backend/package.json', import.meta.url),
)('pdf-lib')

const width = 595.28, margin = 44, gap = 16, top = 765, bottom = 44
const column = (width - margin * 2 - gap) / 2
const color = hex => rgb(...Array.from(Buffer.from(hex.slice(1), 'hex'), channel => channel / 255))

// Extract in reading order. Some originals put a number in its own text run.
async function extract(bytes, expected) {
  const task = getDocument({ data: new Uint8Array(bytes), verbosity: 0 })
  const header = [], clauses = []
  try {
    const source = await task.promise
    for (let i = 1; i <= source.numPages; i++) {
      const { items } = await (await source.getPage(i)).getTextContent()
      for (const { str } of items) {
        const line = str.replaceAll('\uf0b7', '•').replace(/\s+/g, ' ').trim()
        if (!line) continue
        const last = clauses.at(-1)
        if (/^\d+\.( |$)/.test(line)) clauses.push({ heading: line, body: '' })
        else if (!last) header.push(line)
        else if (/^\d+\.$/.test(last.heading)) last.heading += ' ' + line
        else last.body = (last.body + ' ' + line).trim()
      }
    }
  } finally {
    await task.destroy()
  }
  if (!header.length || header.length > 2 || clauses.length !== expected ||
      clauses.some((c, i) => !c.heading.startsWith(i + 1 + '. ') || !c.body))
    throw Error('Check the terms document and its numbered headings')
  return { header, clauses }
}

function wrap({ heading, body }, size, bold, regular) {
  const headWidth = bold.widthOfTextAtSize(heading + '  ', size)
  const lines = []
  let start = headWidth, text = ''
  for (const word of body.split(' ')) {
    const next = text ? text + ' ' + word : word
    if (start + regular.widthOfTextAtSize(next, size) > column) {
      lines.push(text)
      start = 0
      text = word
    } else text = next
  }
  lines.push(text)
  return { heading, headWidth, lines }
}

// Keep clauses whole. Try the largest type first and balance the two columns
// by their actual line counts, allowing room between the rules and the text.
function layout(clauses, bold, regular, quotation) {
  for (let size = quotation ? 9.75 : 11; size >= 7.5; size -= 0.25) {
    if (clauses.some(c => bold.widthOfTextAtSize(c.heading + '  ', size) > column)) continue
    const leading = quotation ? 11.45 : size * 1.16
    const parts = clauses.map(c => wrap(c, size, bold, regular))
    const group = rows => {
      const count = rows.reduce((n, c) => n + c.lines.length, 0)
      return { rows, space: (top - bottom - leading * count) / (rows.length - 1) }
    }
    let best
    for (let i = 2; i <= parts.length - 2; i++) {
      if (quotation && i !== 11) continue
      const columns = [group(parts.slice(0, i)), group(parts.slice(i))]
      const clearance = Math.min(...columns.map(c => c.space))
      if (clearance >= 4 && (!best || clearance > best.clearance))
        best = { size, leading, columns, clearance }
    }
    if (best) return best
    if (quotation) break
  }
  throw Error('Terms no longer fit one page at a readable size')
}

export async function generateTerms(name, count, output) {
  const source = readFileSync(new URL('../backend/' + name + 'Terms.pdf', import.meta.url))
  const { header, clauses } = await extract(source, count)
  const doc = await PDFDocument.create()
  const regular = await doc.embedFont(StandardFonts.TimesRoman)
  const bold = await doc.embedFont(StandardFonts.TimesRomanBold)
  const page = doc.addPage([width, 841.89])
  const quotation = name === 'quotation'
  const edge = quotation ? color(quotationColors.border) : rgb(0, 0, 0)
  const { size, leading, columns } = layout(clauses, bold, regular, quotation)
  function rule(x, y, endX, endY) {
    page.drawLine({ start: { x, y }, end: { x: endX, y: endY }, thickness: 0.45, color: edge })
  }
  if (quotation) {
    page.drawRectangle({
      x: margin, y: top + 7, width: width - 2 * margin, height: 26,
      color: color(quotationColors.bandFill), borderColor: edge, borderWidth: 0.6,
    })
  } else rule(margin, top + 5, width - margin, top + 5)
  for (const [i, text] of header.entries()) {
    const fontSize = i ? 10 : 13
    const x = (width - bold.widthOfTextAtSize(text, fontSize)) / 2
    if (x < margin) throw Error('Title too wide')
    page.drawText(text, { font: bold, size: fontSize, x, y: top + (header.length === 1 ? 15 : i ? 9 : 22) })
  }
  rule(width / 2, top, width / 2, bottom)
  for (const [index, { rows, space }] of columns.entries()) {
    let y = top - size
    const x = margin + index * (column + gap)
    for (const [i, { heading, headWidth, lines }] of rows.entries()) {
      if (i) rule(x, y + size + space / 2, x + column, y + size + space / 2)
      page.drawText(heading, { x, y, font: bold, size })
      for (const [j, line] of lines.entries()) {
        const indent = j ? 0 : headWidth
        if (indent + regular.widthOfTextAtSize(line, size) > column || y < bottom)
          throw Error('Clause exceeds column bounds: ' + heading)
        if (line) page.drawText(line, { x: x + indent, y, font: regular, size })
        y -= leading
      }
      y -= space
    }
  }
  doc.setTitle(header[0])
  doc.setSubject('sha256:' + createHash('sha256').update(source).digest('hex'))
  doc.setCreationDate(new Date(0))
  doc.setModificationDate(new Date(0))
  writeFileSync(output, await doc.save())
  console.log(name, count, 'clauses,', size, 'pt, columns', columns.map(c => c.rows.length))
}

// Rebuild these display copies offline only when a source PDF changes.
if (import.meta.main) {
  const dir = new URL('../frontend/src/assets/terms/', import.meta.url)
  mkdirSync(dir, { recursive: true })
  for (const [name, count] of Object.entries({ amc: 27, newProduct: 15, productReceipt: 23, warranty: 22 }))
    await generateTerms(name, count, new URL(name + 'Terms.pdf', dir))
}
