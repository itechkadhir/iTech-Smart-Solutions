import { isDeepStrictEqual } from 'node:util'
import { digest, text, validateInk } from './signing/validation.js'
import { snapshotOf } from './signing/snapshot.js'
import { amcCoverage } from './amcCoverage.js'
import { reportServiceType } from '../shared/recordOptions.mjs'

// Keep drawings private to the staff editor. The public review only sees reportView.
export async function reportState(db, id, check, lock = false) {
  const [[row]] = await db.execute(
    `SELECT t.id,t.name,t.contact,t.mobile,t.email,t.address,t.issue,t.advanceAmount,
            t.requestType,t.customer,t.amcType,t.amcNumber,t.amcExpiry,
            CAST(r.details AS CHAR) AS details
       FROM tickets t LEFT JOIN service_reports r ON r.ticketId=t.id
      WHERE t.id=? AND t.archivedAt IS NULL${lock ? ' FOR UPDATE' : ''}`, [id],
  )
  check(row, 'Ticket no longer exists. Refresh the page.', 404)
  // Keep the original revision format for unrelated reports.
  const { requestType, customer, amcType, amcNumber, amcExpiry, ...source } = row
  const version = digest(JSON.stringify(requestType === 'AMC' ? row : source)).toString('hex')
  const { details, ...ticket } = source
  const { signatures, ...report } = JSON.parse(details) ?? {}
  const state = { version, report: details ? report : null }
  // A new report follows the current ticket even when staff opened an older history view.
  if (!state.report) state.ticketServiceType = reportServiceType(requestType)
  if (requestType === 'AMC')
    state.amc = await amcCoverage(db, { id, requestType, customer, amcType, amcNumber, amcExpiry }, lock)
  if (signatures) {
    const { snapshot, hash } = snapshotOf({ ...ticket, details: report })
    if (signatures.hash === hash.toString('hex')) {
      state.signatures = signatures
      state.snapshot = snapshot
    }
  }
  return { state, ticket }
}

export function signedReport(current, report, change, check) {
  const { state, ticket } = current
  const { role, input, snapshot, version } = change
  check(version === state.version, 'Report changed. Reopen it before saving.', 409)
  if (!role) return report
  check(role === 'customer' || role === 'engineer', 'Invalid signer.')
  const reviewed = snapshotOf({ ...ticket, details: report })
  check(reviewed.snapshot.amounts && isDeepStrictEqual(JSON.parse(JSON.stringify(reviewed.snapshot)), snapshot),
    'Ticket details changed. Refresh before signing.', 409)
  const hash = reviewed.hash.toString('hex')
  const signatures = state.signatures?.hash === hash ? { ...state.signatures } : { hash }
  if (input === null) {
    check(signatures[role] && isDeepStrictEqual(state.report, report),
      'Reopen the saved report before clearing a signature.', 409)
    delete signatures[role]
    return signatures.customer || signatures.engineer ? { ...report, signatures } : report
  }
  check(!signatures[role], 'This signature is already saved.', 409)
  try {
    const customer = role === 'customer'
    signatures[role] = {
      name: customer ? text(input?.name, 120, 'your full name')
        : text(reviewed.snapshot.report.engineer, 255, 'the service engineer’s name'),
      ...(customer && { remarks: text(input?.remarks ?? '', 2000, 'remarks', false) }),
      ...(!customer && input?.sealed === true && { sealed: true }),
      strokes: validateInk(input?.strokes),
      signedAt: new Date().toISOString().slice(0, 19).replace('T', ' ') + ' UTC',
    }
  } catch (error) {
    if (error.safe) check(false, error.message)
    throw error
  }
  return { ...report, signatures }
}
