// Only an acknowledgement verified against this ticket or a matching email
// approval may be used as current. Archived ink is for staff viewing only.
export function currentTicketApproval(ticket, strokes = ticket.creationSignature, signedAt = ticket.creationSignedAt) {
  if (!ticket.originalAcknowledgement && strokes?.length && signedAt) {
    return { strokes, signedAt, name: ticket.name }
  }
  const approval = ticket.ticketApproval
  return approval?.strokes?.length && approval.signedAt ? approval : null
}
