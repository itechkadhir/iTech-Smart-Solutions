import { amcVersion } from './amcTerms.js'

export const amcConsent = 'I acknowledge the service performed as detailed in this report, subject to the applicable Annual Maintenance Contract terms and conditions. I agree to save my electronic signature with this report.'

export const isAmc = type => type === 'Annual Maintenance Contract' || type === 'AMC'

export function unverifiedAmc() {
  return { version: amcVersion, number: '', start: '', expiry: '', status: 'unverified' }
}

export function ticketAmc(ticket) {
  if (ticket.requestType !== 'AMC') return null
  // Older signatures were collected under the general service terms.
  if (ticket.engineerSignature) return ticket.engineerSignature.amc ?? null
  if (ticket.amc) return ticket.amc
  const amc = unverifiedAmc()
  if (ticket.amcType === 'AMC Renewal') return { ...amc, status: 'renewal' }
  return { ...amc, number: ticket.amcNumber || '', expiry: ticket.amcExpiry || '',
    status: ticket.amcType === 'New AMC' ? 'new' : 'unverified' }
}

// Compare calendar dates at the time of the visit, never against today's date on reprint.
export function coverageNote(amc, date) {
  if (amc.status === 'renewal') return 'Proposed renewal. Verify acceptance and dates.'
  if (amc.status === 'new') return 'Proposed AMC. Verify acceptance and dates.'
  if (date && amc.expiry && date > amc.expiry) return 'AMC expired. Verify renewal and coverage.'
  if (date && amc.start && date < amc.start) return 'AMC not yet active. Verify coverage for this date.'
  if (amc.status !== 'signed' || !amc.number || !amc.start || !amc.expiry || !date)
    return 'Verify AMC coverage against the signed agreement.'
  return 'Subject to the signed AMC and its exclusions.'
}

export function callDate(value) {
  return new Date(value).toLocaleDateString('sv-SE', { timeZone: 'Asia/Kolkata' })
}
