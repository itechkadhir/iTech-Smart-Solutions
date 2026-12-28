import { randomBytes } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { check, digest, tokenHash, invalid } from './signing/validation.js'
import { sendWarrantyRequest } from './signing/mail.js'
import { warrantyPdf } from './receiptPdf.js'
import { warrantyVersion } from '../frontend/src/warrantyTerms.js'

export { warrantyVersion }
export const signingSetup = 'Remote signing needs a dedicated HTTPS address. Set AGREEMENT_PUBLIC_URL in the local signing settings and restart iTech, or use Sign on Device.'

// The opaque secret stays in the URL fragment. Only its digest is stored, inside
// the same versioned receipt as the details the customer will be shown.
export async function invite(receipt, origin, transport) {
  check(origin?.startsWith('https://'), signingSetup, 409)
  const pdf = readFileSync(warrantyPdf)
  check(
    digest(pdf).toString('hex') === warrantyVersion,
    'Warranty terms have changed. Check the terms file.',
    409,
  )
  const secret = randomBytes(32).toString('base64url')
  const token = Buffer.from(receipt.ticketId).toString('base64url') + '.' + secret
  const expiresAt = new Date(Date.now() + 24 * 3600000).toISOString()
  await sendWarrantyRequest(receipt, origin + '/sign#warranty.' + token, expiresAt, pdf, transport)
  return { hash: tokenHash(secret).toString('hex'), expiresAt, origin }
}

export function warrantyCustomer(read, save, finalize) {
  return async (action, body) => {
    check(typeof body.token === 'string' && /^[\w-]{1,512}\.[\w-]{43}$/.test(body.token))
    const [encoded, secret] = body.token.split('.')
    const id = Buffer.from(encoded, 'base64url').toString()
    const hash = tokenHash(secret).toString('hex')
    const result = await read(id, async (connection, state) => {
      const { receipt, invitation } = state
      check(
        invitation?.hash === hash &&
          receipt.ticketId === id &&
          receipt.warrantyVersion === warrantyVersion &&
          !receipt.customerInk,
        invalid,
        410,
      )
      if (action === 'review') {
        const { ticketId, number, items, customer, invoiceDate, engineer } = receipt
        return {
          ticketId,
          number,
          items,
          invoiceDate,
          engineer,
          warrantyVersion,
          customer: { name: customer.name, contact: customer.contact },
        }
      }
      check(action === 'sign')
      return save(connection, state, { ...body, action: 'sign', role: 'customer' }, 'email')
    })
    if (action === 'review') return result
    await finalize(result)
    return { signed: true }
  }
}
