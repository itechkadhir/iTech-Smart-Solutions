import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { getDocument, OPS } from '../../frontend/node_modules/pdfjs-dist/legacy/build/pdf.mjs'
import { borderedTerms } from '../../backend/termsPdf.js'
import { appendTerms } from '../../backend/receiptPdf.js'
import { renderReceipt } from '../../backend/signing/pdf.js'
import { amcVersion } from '../../frontend/src/amcTerms.js'

async function inspect(bytes, start = 1, framed = false) {
  const task = getDocument({ data: new Uint8Array(bytes), verbosity: 0 })
  try {
    const pdf = await task.promise
    const pages = []
    for (let number = start; number <= pdf.numPages; number++) {
      const page = await pdf.getPage(number)
      const items = (await page.getTextContent()).items.filter(item => item.str.trim())
      pages.push(items.map(item => item.str).join(' ').replace(/\s+/g, ' '))
      if (!framed) continue

      const [, , width, height] = page.view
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
        assert.deepEqual(Array.from(frames[i][2]), [0, 0, width - inset * 2, height - inset * 2])
      }
    }
    return pages
  } finally {
    await task.destroy()
  }
}

for (const name of ['afterService', 'amc', 'newProduct', 'productReceipt', 'quotation', 'warranty']) {
  test(name + ' terms keep all clauses, page breaks and clear black borders', async () => {
    const file = new URL('../../backend/' + name + 'Terms.pdf', import.meta.url)
    const original = readFileSync(file)
    const expected = await inspect(original)
    assert.deepEqual(await inspect(await borderedTerms(file), 1, true), expected)
    const definition = { defaultStyle: { font: 'Serif' }, content: ['Test document'] }
    const attached = await appendTerms(await renderReceipt(definition), file)
    assert.deepEqual(await inspect(attached, 2, true), expected)
    if (name === 'amc') {
      const report = await renderReceipt({ ...definition, amcVersion })
      assert.deepEqual(await inspect(report, 2, true), expected)
    }
    assert.deepEqual(readFileSync(file), original)
  })
}
