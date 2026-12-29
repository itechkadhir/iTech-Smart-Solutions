import { readFileSync, writeFileSync } from 'node:fs'
import { quotationColors } from '../frontend/src/quotationDefinition.js'
import { createRequire } from 'node:module'
import { getDocument } from '../frontend/node_modules/pdfjs-dist/legacy/build/pdf.mjs'
const { PDFDocument, StandardFonts, rgb } = createRequire(
  new URL('../backend/package.json', import.meta.url),
)('pdf-lib')
// Run with node tools/quotationTerms.mjs when the client supplies revised terms.
// Reflow the original wording offline so the API only needs to append one static page.
const original = await getDocument({
  data: new Uint8Array(readFileSync(new URL('../backend/quotationTerms.pdf', import.meta.url))),
  verbosity: 0,
}).promise
let clauses = [],
  title
for (let i = 1; i <= original.numPages; i++) {
  const { items } = await (await original.getPage(i)).getTextContent()
  for (const { str } of items) {
    if (!str.trim()) continue
    if (!title) title = str
    else if (/^\d+\. /.test(str)) clauses.push({ heading: str, body: '' })
    else clauses.at(-1).body = (clauses.at(-1).body + ' ' + str).trim()
  }
}
if (clauses.length !== 23 || clauses.some((c, i) => !c.heading.startsWith(i + 1 + '. ') || !c.body))
  throw Error('Check the terms document')
const doc = await PDFDocument.create()
const regular = await doc.embedFont(StandardFonts.TimesRoman)
const bold = await doc.embedFont(StandardFonts.TimesRomanBold)
const page = doc.addPage([595.28, 841.89])
const color = hex => rgb(...Array.from(Buffer.from(hex.slice(1), 'hex'), channel => channel / 255))
const edge = color(quotationColors.border)
const tint = color(quotationColors.bandFill)
const width = 595.28,
  margin = 44,
  gap = 16,
  col = (width - margin * 2 - gap) / 2
const top = 765,
  bottom = 44
function wrap({ heading, body }, size) {
  const lines = []
  const headWidth = bold.widthOfTextAtSize(heading + '  ', size)
  let start = headWidth,
    text = ''
  for (const word of body.split(/\s+/)) {
    const next = text ? text + ' ' + word : word
    if (start + regular.widthOfTextAtSize(next, size) > col) {
      lines.push(text)
      start = 0
      text = word
    } else text = next
  }
  lines.push(text)
  return { heading, headWidth, lines }
}
const size = 9.75,
  leading = 11.45
page.drawRectangle({
  x: margin,
  y: top + 7,
  width: width - 2 * margin,
  height: 26,
  color: tint,
  borderColor: edge,
  borderWidth: 0.6,
})
page.drawText(title, {
  font: bold,
  size: 13,
  x: (width - bold.widthOfTextAtSize(title, 13)) / 2,
  y: top + 15,
})
function rule(x, y, endX, endY) {
  page.drawLine({ start: { x, y }, end: { x: endX, y: endY }, thickness: 0.45, color: edge })
}
rule(width / 2, top, width / 2, bottom)
for (const [index, group] of [clauses.slice(0, 11), clauses.slice(11)].entries()) {
  const parts = group.map((c) => wrap(c, size))
  const count = parts.reduce((n, c) => n + c.lines.length, 0)
  const space = (top - bottom - leading * count) / (parts.length - 1)
  if (space < 4) throw Error('Clauses no longer fit')
  let y = top - size
  const x = margin + index * (col + gap)
  for (const [i, { heading, headWidth, lines }] of parts.entries()) {
    if (i) rule(x, y + size + space / 2, x + col, y + size + space / 2)
    page.drawText(heading, { x, y, font: bold, size })
    for (const [j, line] of lines.entries()) {
      if ((j ? 0 : headWidth) + regular.widthOfTextAtSize(line, size) > col)
        throw Error('Text exceeds column width')
      if (line) page.drawText(line, { x: j ? x : x + headWidth, y, font: regular, size })
      y -= leading
    }
    y -= space
  }
}
doc.setTitle(title)
writeFileSync(new URL('../backend/quotationTermsCompact.pdf', import.meta.url), await doc.save())
