import { once } from 'node:events'
import { liveTransfers } from './store.js'
import { publicSite } from './public.js'
import { emailReady } from './mail.js'
import { staffRoutes } from './staff.js'
import { signingConfig } from './validation.js'

// Both listeners share live connections in this process. Only the customer
// listener can be published to the signing origin.
export async function startSigning(db, env, listeners = []) {
  const config = signingConfig(env)
  config.smtp = !config.preview && emailReady(env)
  const port = Number(env.SIGNING_PORT || 3012)
  if (port === Number(env.PORT)) throw Error('Use a separate signing port')
  const transfers = liveTransfers(db, config)
  const warranty = {}
  if (!config.preview) config.warranty = warranty
  const signingSite = publicSite(transfers, config)
  const server = signingSite.listen(port, '127.0.0.1')
  await once(server, 'listening')
  listeners.push(server)
  if (!config.preview) warranty.origin = () => server.listening ? config.origin : null
  // Give emailed ticket agreements their own public origin, independent of reports.
  const agreementUrl = env.AGREEMENT_PUBLIC_URL || env.AGREEMENT_TEST_ORIGIN
  if (config.preview && agreementUrl) {
    const agreementPort = Number(env.AGREEMENT_PORT || 3013)
    try {
      if (!Number.isInteger(agreementPort) || agreementPort < 1 || agreementPort > 65535 ||
          agreementPort === Number(env.PORT) || agreementPort === port) {
        throw Error('Use a separate acknowledgement port')
      }
      const { origin } = signingConfig({ PUBLIC_APP_URL: agreementUrl })
      const site = publicSite({
        customer: (action, token, input) => transfers.customer(action, token, input, true),
      }, { origin, warranty })
      const listener = site.listen(agreementPort, '127.0.0.1')
      await once(listener, 'listening')
      listeners.push(listener)
      config.agreementOrigin = () => listener.listening ? origin : null
      warranty.origin = config.agreementOrigin
    } catch {
      console.warn('Agreement signing unavailable. Check the HTTPS origin and port %s.', agreementPort)
    }
  } else if (config.preview && env.AGREEMENT_WIFI_IP) {
    try {
      const { startWifiSigning } = await import('./wifi.js')
      config.agreementOrigin = await startWifiSigning(transfers, env, port)
    } catch {
      console.warn('Wi-Fi signing unavailable. Check the address and certificate. Using local preview.')
    }
  }
  return Object.assign(staffRoutes(transfers, env), { warranty, signingSite })
}
