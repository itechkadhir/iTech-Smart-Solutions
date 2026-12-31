import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { getDocument, OPS } from '../../frontend/node_modules/pdfjs-dist/legacy/build/pdf.mjs'
import { borderedTerms } from '../../backend/termsPdf.js'
import { appendTerms } from '../../backend/receiptPdf.js'
import { renderReceipt } from '../../backend/signing/pdf.js'
import { amcVersion } from '../../frontend/src/amcTerms.js'
import { serviceTerms } from '../../frontend/src/serviceTerms.js'
import { warrantyTerms } from '../../frontend/src/warrantyTerms.js'
import { termsPage } from '../../frontend/src/reportDefinition.js'

async function inspect(bytes, start = 1, framed = false) {
  const task = getDocument({ data: new Uint8Array(bytes), verbosity: 0 })
  try {
    const pdf = await task.promise
    const pages = []
    for (let number = start; number <= pdf.numPages; number++) {
      const page = await pdf.getPage(number)
      const items = (await page.getTextContent()).items.filter(item => item.str.trim())
      pages.push(items.map(item => item.str).join(' ').replace(/\s+/g, ' ').replaceAll('\uf0b7', '•').trim())
      if (!framed) continue

      const [, , width, height] = page.view
      assert.ok(Math.abs(width - 595.28) < 1 && Math.abs(height - 841.89) < 1, 'Expected portrait A4 terms')
      for (const { transform, width: w, height: h } of items) {
        const [, , , , x, y] = transform
        assert.ok(x > 36 && x + w < width - 36 && y - 0.2 * h > 36 && y + h < height - 36,
          'Text touches the border on terms page ' + number)
      }
      const { fnArray, argsArray } = await page.getOperatorList()
      const values = op => argsArray.filter((_, i) => fnArray[i] === op)
      assert.deepEqual(values(OPS.setLineWidth).slice(-2), [[2.25], [0.8]])
      assert.deepEqual(values(OPS.setStrokeRGBColor).slice(-2), [['#000000'], ['#000000']])
      const frames = values(OPS.constructPath).slice(-2)
      for (const [i, inset] of [30, 33].entries()) {
        // PDF.js returns Float32 path bounds even when the A4 page has decimal dimensions.
        const bounds = Array.from(frames[i][2], n => Number(n.toFixed(2)))
        assert.deepEqual(bounds, [0, 0, width - inset * 2, height - inset * 2])
      }
    }
    return pages
  } finally {
    await task.destroy()
  }
}

for (const name of ['afterService', 'amc', 'newProduct', 'productReceipt', 'quotation', 'warranty']) {
  test(name + ' terms keep every clause on one page with clear black borders', async () => {
    const source = new URL('../../backend/' + name + 'Terms.pdf', import.meta.url)
    const file = name === 'quotation' ? new URL('quotationTermsCompact.pdf', source) : source
    const original = readFileSync(source)
    const expected = [(await inspect(original)).join(' ')]
    assert.deepEqual(await inspect(await borderedTerms(file), 1, true), expected)
    const definition = { defaultStyle: { font: 'Serif' }, content: ['Test document'] }
    const attached = await appendTerms(await renderReceipt(definition), file)
    assert.deepEqual(await inspect(attached, 2, true), expected)
    if (name === 'amc') {
      const report = await renderReceipt({ ...definition, amcVersion })
      assert.deepEqual(await inspect(report, 2, true), expected)
    }
    assert.deepEqual(readFileSync(source), original)
  })
}

test('a different source revision cannot silently reuse cached AMC terms', async () => {
  const file = new URL('../../backend/amcTerms.pdf', import.meta.url)
  await borderedTerms(file)
  await assert.rejects(borderedTerms(file, readFileSync(new URL('warrantyTerms.pdf', file))), /does not match/)
})

for (const terms of [serviceTerms, warrantyTerms]) {
  const warranty = terms === warrantyTerms
  const title = (warranty ? 'Warranty' : 'Service') + ' Terms and Conditions'
  test(title + ' fit on a single ticket or report page', async () => {
    const bytes = await renderReceipt({
      pageSize: 'A4', pageMargins: [45, 43, 45, 49],
      defaultStyle: { font: 'Serif', fontSize: 10.5 },
      content: ['Test body', termsPage(terms, warranty)],
    })
    const pages = await inspect(bytes, 2)
    assert.equal(pages.length, 1)
    // pdfmake emits a list marker after the first line of each service clause.
    assert.deepEqual(pages[0].match(/\b\d+\. /g), terms.map((_, i) => (i + 1) + '. '))
    const expected = terms.map(t => t.title + ': ' + t.description)
    assert.equal(pages[0].replace(/\b\d+\. /g, '').replace(/-\s+/g, '-'), [title, ...expected].join(' '))
  })
}
