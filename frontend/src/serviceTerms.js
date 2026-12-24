import { serviceTerms } from '../../shared/reports/serviceTerms.mjs'

export * from '../../shared/reports/serviceTerms.mjs'

function displayText(text) {
  if (typeof text !== 'string') return text
  return text
    .replace(/\b(service) request\b/gi, '$1')
    .replace(/\bproduct sales\b/gi, match => match[0] === 'P' ? 'Sales' : 'sales')
}

// Format a copy only. The original terms remain part of the signed snapshot.
export function displayTerms(savedTerms) {
  if (!savedTerms) return serviceTerms
  return savedTerms.map(term => ({
    ...term,
    title: displayText(term.title),
    description: displayText(term.description),
  }))
}
