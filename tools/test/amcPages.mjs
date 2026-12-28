import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { getDocument } from '../../frontend/node_modules/pdfjs-dist/legacy/build/pdf.mjs'
import { amcTerms, amcVersion } from '../../frontend/src/amcTerms.js'

export const original = readFileSync(new URL('../../backend/amcTerms.pdf', import.meta.url))
assert.equal(createHash('sha256').update(original).digest('hex'), amcVersion)

async function pages(bytes) {
  const task = getDocument({ data: new Uint8Array(bytes), verbosity: 0 })
  try {
    const doc = await task.promise
    const result = []
    for (let i = 1; i <= doc.numPages; i++) {
      const page = await doc.getPage(i)
      result.push((await page.getTextContent()).items.map(i => i.str).join(' ').replace(/\s+/g, ' ').trim())
    }
    return result
  } finally {
    await task.destroy()
  }
}
const terms = await pages(original)
assert.equal(terms.length, 4)
assert.equal(amcTerms.length, 27)
assert.equal(terms.join(' ').replaceAll('\uf0b7', '•').replace(/^.*?TERMS & CONDITIONS /, ''),
  amcTerms.map((t, i) => (i + 1) + '. ' + t.title + ' ' + t.description).join(' '))

export async function checkAmcPdf(bytes) {
  const result = await pages(bytes)
  assert.deepEqual(result.slice(-4), terms)
  const body = result.slice(0, -4).join(' ')
  assert.match(body, /Refer to the AMC Terms and Conditions/)
  assert.doesNotMatch(body, /Service Visit Charges|No Warranty on Services/)
  return body
}
