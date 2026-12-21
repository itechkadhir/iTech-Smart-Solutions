import { read, utils } from 'xlsx'
import { openWorkbook } from './customerWorkbook.js'

let book
self.onmessage = async ({ data: { file, name } }) => {
  try {
    if (file) book = await openWorkbook(file, { read, utils })
    const selected = name ?? book.names[0]
    self.postMessage({ names: book.names, name: selected, sheet: book.sheet(selected) })
  } catch (error) {
    self.postMessage({ error: error.message })
  }
}
