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
      result.push((await page.getTextContent()).items.map(i => i.str).join(' ')
        .replace(/\s+/g, ' ').replaceAll('\uf0b7', '•').trim())
    }
    return result
  } finally {
    await task.destroy()
  }
}
const terms = await pages(original)
assert.equal(terms.length, 4)
assert.equal(amcTerms.length, 27)
const fullText = terms.join(' ')
assert.equal(fullText.replace(/^.*?TERMS & CONDITIONS /, ''),
  amcTerms.map((t, i) => (i + 1) + '. ' + t.title + ' ' + t.description).join(' '))

export async function checkAmcTerms(bytes) {
  const result = await pages(bytes)
  assert.equal(result.pop(), fullText)
  return result
}

export async function checkAmcPdf(bytes) {
  const body = (await checkAmcTerms(bytes)).join(' ')
  assert.match(body, /Refer to the AMC Terms and Conditions/)
  assert.doesNotMatch(body, /Service Visit Charges|No Warranty on Services/)
  return body
}
