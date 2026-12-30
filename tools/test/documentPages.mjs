import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { getDocument } from '../../frontend/node_modules/pdfjs-dist/legacy/build/pdf.mjs'
import { serviceReportTerms } from '../../frontend/src/serviceReportTerms.js'
import { serviceTerms } from '../../frontend/src/serviceTerms.js'
import { warrantyTerms } from '../../frontend/src/warrantyTerms.js'

// List expected outputs independently of what the browser managed to save.
// A missing export must fail the run even if all remaining PDFs are valid.
const samples = {
  quotation: 'quotation',
  'quotation-long': 'quotation',
  amc: 'amc',
  'amc-long': 'amc',
  'receipt-service': 'productReceipt',
  'receipt-amc': 'productReceipt',
  'receipt-warranty': 'warranty',
  'receipt-long': 'warranty',
  'challan-project': 'newProduct',
  'challan-sales': 'newProduct',
  'challan-service': 'afterService',
  'challan-long': 'afterService',
  'report-service': 'Service Report',
  'report-warranty': 'Warranty',
  'report-amc': 'amc',
  'report-long': 'Service Report',
}
for (const [type, terms] of Object.entries({
  'Service request': 'Service',
  'Product sales': null,
  Project: null,
  Warranty: 'Warranty',
  AMC: 'amc',
})) {
  for (const state of ['Not approved', 'Approved']) samples['ticket-' + type + '-' + state] = terms
}
for (const type of ['Sales', 'Project', 'Warranty', 'New AMC', 'Existing AMC', 'AMC Renewal', 'On-Call']) {
  samples['ticket-engineer-' + type] = type.includes('AMC')
    ? 'amc'
    : type === 'On-Call'
      ? 'Service'
      : type === 'Warranty'
        ? 'Warranty'
        : null
}

const clean = (text) => text.replaceAll('\uf0b7', '•').replace(/\s+/g, ' ').trim()

async function readPages(bytes, inspect) {
  const task = getDocument({
    data: new Uint8Array(bytes),
    verbosity: 0,
    isEvalSupported: false,
    stopAtErrors: true,
  })
  try {
    const doc = await task.promise
    const pages = []
    for (let i = 1; i <= doc.numPages; i++) {
      const page = await doc.getPage(i)
      const { items } = await page.getTextContent()
      const text = clean(items.map((item) => item.str).join(' '))
      if (inspect)
        await inspect(
          page,
          items.filter((item) => item.str.trim()),
          text,
          doc.canvasFactory,
          i === doc.numPages,
        )
      pages.push(text)
      page.cleanup()
    }
    return pages
  } finally {
    await task.destroy()
  }
}

const source = new Map()
async function checkTerms(kind, text) {
  if (kind === 'Warranty' || kind === 'Service' || kind === 'Service Report') {
    const terms = kind === 'Service Report' ? serviceReportTerms : kind === 'Service' ? serviceTerms : warrantyTerms
    const title = kind === 'Warranty' ? 'Warranty' : 'Service'
    assert.deepEqual(
      text.match(/\b\d+\. /g),
      terms.map((_, i) => i + 1 + '. '),
    )
    const clauses = terms.map((t) => t.title + ': ' + t.description)
    assert.equal(
      text.replace(/\b\d+\. /g, '').replace(/-\s+/g, '-'),
      [title + ' Terms and Conditions', ...clauses].join(' '),
      'Incorrect terms or clause order',
    )
  } else {
    if (!source.has(kind)) {
      const file = new URL('../../backend/' + kind + 'Terms.pdf', import.meta.url)
      source.set(kind, (await readPages(readFileSync(file))).join(' '))
    }
    assert.equal(text, source.get(kind), 'Incorrect or incomplete terms')
  }
}

// Estimate the occupied centre of each run, excluding spaces between lines.
// Flag substantial intersections, not kerning or adjacent letters.
function checkText(items, width, height) {
  const runs = []
  for (const { str, transform, width: w, height: h } of items) {
    const [, , , , x, y] = transform
    assert.ok(
      x > 33 && x + w < width - 33 && y - 0.15 * h > 33 && y + 0.8 * h < height - 33,
      'Text outside inner frame: ' + str.slice(0, 55),
    )
    // Seal lettering follows a circle. Horizontal boxes cannot model those glyphs.
    // Still check their margins above and the entire rendered seal below.
    if (transform[1] !== 0 || transform[0] < 0) continue
    const box = { x, right: x + w, top: y + 0.7 * h, bottom: y, str }
    for (const prev of runs) {
      const overlap = Math.min(prev.right, box.right) - Math.max(prev.x, x)
      const depth = Math.min(prev.top, box.top) - Math.max(prev.bottom, y)
      assert.ok(
        overlap < 2 || depth < 2,
        'Text collision: ' + prev.str.slice(0, 35) + ' / ' + str.slice(0, 35),
      )
    }
    runs.push(box)
  }
}

async function inspect(kind, page, items, text, factory, last) {
  const viewport = page.getViewport({ scale: 1 })
  const { width, height } = viewport
  // The original after-service terms are US Letter. Preserve their page box
  // and check ink against the actual frame, including on long challans.
  if (kind === 'afterService' && last) {
    assert.deepEqual([width, height], [612, 792], 'Unexpected after-service terms dimensions')
    console.log('NOTICE After Service terms use US Letter on an A4 document')
  } else {
    assert.ok(Math.abs(width - 595) < 2 && Math.abs(height - 842) < 2, 'Expected portrait A4')
  }
  assert.ok(text.length > 10 && !text.includes('\ufffd'), 'Missing or invalid text')
  checkText(items, width, height)
  // Parsing alone can pass even when the PDF viewer shows a blank sheet.
  const surface = factory.create(Math.ceil(width), Math.ceil(height))
  try {
    await page.render({ canvasContext: surface.context, viewport }).promise
    const {
      data,
      width: w,
      height: h,
    } = surface.context.getImageData(0, 0, surface.canvas.width, surface.canvas.height)
    let ink = 0,
      outside = 0
    for (let y = 0; y < h; y++)
      for (let x = 0; x < w; x++) {
        const p = (y * w + x) * 4
        if (data[p] + data[p + 1] + data[p + 2] > 480) continue
        const edge = Math.min(x, y, w - 1 - x, h - 1 - y)
        if (edge < 27) outside++
        if (edge > 36) ink++
      }
    assert.ok(ink > 150, 'No visible body content')
    assert.equal(outside, 0, 'Ink in outer margin')
  } finally {
    factory.destroy(surface)
  }
}

// Check for lost or repeated rows and paragraphs across page boundaries.
const continuations = {
  'quotation-long': [/Sample(?! Signatory)/g, 22 * 80],
  'report-long': [/Diagnostic step/g, 600],
  'receipt-long': [/Long description/g, 2 * 150],
  'challan-long': [/Device /g, 10 * 32],
  'amc-long': [/HP LaserJet/g, 18],
}

const folder = process.argv[2]
const files = readdirSync(folder).filter((file) => file.endsWith('.pdf'))
assert.deepEqual(
  files.sort(),
  Object.keys(samples)
    .map((name) => name + '.pdf')
    .sort(),
)
let pages = 0,
  termsPages = 0
const errors = []
for (const [name, kind] of Object.entries(samples)) {
  let index = 0
  try {
    const bytes = readFileSync(join(folder, name + '.pdf'))
    assert.equal(bytes.subarray(0, 5).toString(), '%PDF-')
    const texts = await readPages(bytes, async (...args) => {
      index++
      await inspect(kind, ...args)
    })
    const body = texts.length - Number(Boolean(kind))
    if (continuations[name]) {
      assert.ok(body > 1, 'Missing continuation')
      const [pattern, count] = continuations[name]
      const content = texts.slice(0, body).join(' ')
      assert.equal(content.match(pattern)?.length, count, 'Lost or repeated continuation text')
    } else assert.equal(body, 1, 'Unexpected body pagination')
    if (kind) {
      await checkTerms(kind, texts.at(-1))
      termsPages++
    }
    pages += texts.length
    console.log('PASS PDF', name, texts.length)
  } catch (error) {
    errors.push(name + ' page ' + index + ' - ' + error.message.slice(0, 150))
  }
}
assert.equal(errors.length, 0, errors.join('\n'))
console.log('PDF verification passed', files.length, 'files', pages, 'pages', termsPages, 'terms pages')
