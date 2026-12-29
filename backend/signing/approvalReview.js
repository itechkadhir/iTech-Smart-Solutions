import { customerKey } from '../../shared/customerKey.mjs'
import { requestLabel, serviceLabel } from '../../shared/recordOptions.mjs'
import { serviceTerms } from '../../frontend/src/serviceTerms.js'
import { warrantyTerms } from '../../frontend/src/warrantyTerms.js'
import { amcTerms } from '../../frontend/src/amcTerms.js'
import { ticketTimestamp } from '../readModels.js'
import { digest } from './validation.js'

export const ticketConsent = {
  version: 2,
  text: 'I have reviewed this request and agree to the Service Terms and Conditions. ' +
    'I agree that iTech may create this ticket and save my signature with it for staff to view.',
}

const termsByService = {
  'On-Call Service': serviceTerms,
  AMC: amcTerms,
  Warranty: warrantyTerms,
}

// The customer approves the displayed details, not internal status, feedback or routing.
export function reviewOf(ticket, lines) {
  const type = requestLabel(ticket.requestType)
  const service = type === 'Service' ? serviceLabel(ticket.requestType) : null
  const summary = {
    ticketId: ticket.id,
    name: ticket.name,
    contact: ticket.contact,
    requestType: ticket.requestType,
    issue: ticket.issue,
    products: lines.map(({ product, brand, model, quantity, problem, serials }) => ({
      product,
      brand,
      model,
      quantity,
      problem,
      ...(service !== 'On-Call Service' && { serials }),
    })),
    promisedAt: ticket.promisedAt && ticketTimestamp(ticket.promisedAt),
    approximateServiceCharge: ticket.approximateServiceCharge,
    advanceAmount: ticket.advanceAmount,
    ...(service === 'Warranty' && {
      invoiceNumber: ticket.invoiceNumber,
      invoiceDate: ticket.invoiceDate,
    }),
    ...(service === 'AMC' && {
      amcType: ticket.amcType,
      amcNumber: ticket.amcNumber,
      amcExpiry: ticket.amcExpiry,
    }),
    terms: termsByService[service],
  }
  const consent =
    'I have reviewed and approve this ticket' +
    (service
      ? ' and agree to the ' +
        (service === 'On-Call Service' ? 'Service' : service) +
        ' Terms and Conditions'
      : '') +
    '. I agree that iTech may save my signature with this ticket for staff to view.' +
    (service === 'AMC' ? ' This does not create or renew an AMC.' : '')
  const customer = {
    key: customerKey(ticket),
    type: ticket.type,
    name: ticket.name,
    contact: ticket.contact,
    email: ticket.email,
    mobile: ticket.mobile,
    address: ticket.address,
    ...(ticket.type === 'Company' && { gst: ticket.gst }),
  }
  // The public signing response contains only summary and consent. The remaining
  // fields bind it to one saved ticket, customer and edit, even after an undo.
  const details = { customer, createdAt: ticket.createdAt, revision: ticket.approvalRevision, summary }
  if (ticket.coverageRevision) details.coverageRevision = ticket.coverageRevision
  const hash = digest(JSON.stringify({ ...details, consent }))
  return { summary, consent, details, hash }
}

export function signatureCustomer(ticket) {
  return digest(JSON.stringify([customerKey(ticket), ticket.name]))
}

export function creationHash(review) {
  return digest(JSON.stringify({ ...review.details, consent: ticketConsent.text, version: ticketConsent.version }))
}

// Older creation records lack an independent fingerprint of the saved ticket.
// Preserve their ink as evidence without attaching it to today's details.
export function currentCreation(signature, ticket, review) {
  return !!signature?.contentHash && signature.customerHash.equals(signatureCustomer(ticket)) &&
    signature.contentHash.equals(creationHash(review))
}

export function matchesReview(row, review) {
  if (!row?.reviewHash) return false
  if (row.reviewHash.equals(review.hash)) return true
  // Existing email approvals and invitations had a full review hash but no
  // revision. They may match only until the first customer-facing edit.
  const { customer, createdAt, revision, summary } = review.details
  return revision === 0 && !review.details.coverageRevision && row.reviewHash.equals(digest(JSON.stringify([
    customer.key, customer.email, customer.address, customer.mobile, createdAt, summary, review.consent,
  ])))
}
