import pdfMake from 'pdfmake/build/pdfmake'
import regular from '@fontsource/noto-serif/files/noto-serif-latin-400-normal.woff?inline'
import bold from '@fontsource/noto-serif/files/noto-serif-latin-700-normal.woff?inline'
import currency from '@fontsource/noto-serif/files/noto-serif-latin-ext-700-normal.woff?inline'
import logo from './assets/itech-smart.png?inline'
import { reportDefinition } from './reportDefinition.js'
import { serviceTerms } from './serviceTerms.js'

pdfMake.addVirtualFileSystem({
  'regular.woff': regular.split(',')[1],
  'bold.woff': bold.split(',')[1],
  'currency.woff': currency.split(',')[1],
})

pdfMake.addFonts({
  Serif: { normal: 'regular.woff', bold: 'bold.woff' },
  Currency: { normal: 'currency.woff', bold: 'currency.woff' },
})

export function createReportPdf(ticket, report, amounts, signature) {
  return pdfMake.createPdf(reportDefinition(ticket, report, amounts, logo, serviceTerms, signature))
}
