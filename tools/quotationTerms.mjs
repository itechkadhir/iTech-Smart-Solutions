import { generateTerms } from './compactTerms.mjs'

// Keep the existing quotation-only rebuild command and slate-blue styling.
await generateTerms('quotation', 23, new URL('../backend/quotationTermsCompact.pdf', import.meta.url))
