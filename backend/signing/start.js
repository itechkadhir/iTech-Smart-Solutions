import { once } from 'node:events'
import { liveTransfers } from './store.js'
import { publicSite } from './public.js'
import { emailReady } from './mail.js'
import { staffRoutes } from './staff.js'
import { signingConfig } from './validation.js'

// Both listeners share live connections in this process. Only the customer
// listener can be published to the signing origin.
export async function startSigning(db, env) {
  const config = signingConfig(env)
  config.smtp = !config.preview && emailReady(env)
  const port = Number(env.SIGNING_PORT || 3012)
  if (port === Number(env.PORT)) throw Error('Use a separate signing port')
  const transfers = liveTransfers(db, config)
  const server = publicSite(transfers, config).listen(port, '127.0.0.1')
  await once(server, 'listening')
  return staffRoutes(transfers, env)
}
