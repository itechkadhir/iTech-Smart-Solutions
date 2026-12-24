import pdfMake from 'pdfmake/build/pdfmake.min.js'
import regular from '@fontsource/noto-serif/files/noto-serif-latin-400-normal.woff?inline'
import bold from '@fontsource/noto-serif/files/noto-serif-latin-700-normal.woff?inline'
import currency from '@fontsource/noto-serif/files/noto-serif-latin-ext-700-normal.woff?inline'
import logo from './assets/itech-smart.png?inline'
import { quotationDefinition } from './quotationDefinition.js'
import { reportDefinition } from './reportDefinition.js'
import { reportTicket } from './tickets.js'
import { ticketDefinition } from './ticketDefinition.js'
import { displayTerms } from './serviceTerms.js'

pdfMake.addVirtualFileSystem({
  'regular.woff': regular.split(',')[1],
  'bold.woff': bold.split(',')[1],
  'currency.woff': currency.split(',')[1],
})

pdfMake.addFonts({
  Tamil: { normal: 'tamil.woff', bold: 'tamil.woff' },
  Devanagari: { normal: 'devanagari.woff', bold: 'devanagari.woff' },
  Serif: { normal: 'regular.woff', bold: 'bold.woff' },
  Currency: { normal: 'currency.woff', bold: 'currency.woff' },
})

// Load only the script fonts requested by the finished template, including signer names.
const scriptFonts = {
  Tamil: () => import('@fontsource/noto-serif-tamil/files/noto-serif-tamil-tamil-700-normal.woff?inline'),
  Devanagari: () => import('@fontsource/noto-serif-devanagari/files/noto-serif-devanagari-devanagari-700-normal.woff?inline'),
}
const registered = new Set()

function collectFonts(node, fonts) {
  if (!node || typeof node !== 'object') return
  if (Object.hasOwn(scriptFonts, node.font)) fonts.add(node.font)
  for (const [key, child] of Object.entries(node)) {
    if (key !== 'canvas') collectFonts(child, fonts)
  }
}

async function registerFont(name) {
  if (registered.has(name)) return
  const { default: data } = await scriptFonts[name]()
  pdfMake.addVirtualFileSystem({ [name.toLowerCase() + '.woff']: data.split(',')[1] })
  registered.add(name)
}

export async function createReportPdf(ticket, report, amounts, signature, stamp, engineerStrokes) {
  const signed = report.signed
  const definition = reportDefinition(
    reportTicket(ticket, signed),
    signed?.pricing ? { ...report, pricing: signed.pricing } : report,
    signed?.snapshot.amounts ?? amounts,
    logo,
    displayTerms(signed?.snapshot.terms),
    signed ?? signature,
    signed && stamp,
    signed && engineerStrokes,
  )
  return renderPdf(definition)
}

export function createTicketPdf(ticket, signature) {
  return renderPdf(ticketDefinition(ticket, signature, logo))
}

export async function createQuotationPdf(quote) {
  const { default: fonts } = await import('pdfmake/build/fonts/Roboto.js')
  pdfMake.addFontContainer(fonts)
  return renderPdf(quotationDefinition(quote, logo))
}

async function renderPdf(definition) {
  const fonts = new Set()
  collectFonts(definition.content, fonts)
  await Promise.all([...fonts].map(registerFont))
  return pdfMake.createPdf(definition)
}
