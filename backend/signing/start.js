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
  // Give emailed ticket agreements their own public origin, independent of reports.
  const agreementUrl = env.AGREEMENT_PUBLIC_URL || env.AGREEMENT_TEST_ORIGIN
  if (config.preview && agreementUrl) {
    try {
      const { origin } = signingConfig({ PUBLIC_APP_URL: agreementUrl })
      const site = publicSite({
        customer: (action, token, input) => transfers.customer(action, token, input, true),
      }, { origin })
      const listener = site.listen(3013, '127.0.0.1')
      await once(listener, 'listening')
      config.agreementOrigin = () => listener.listening ? origin : null
    } catch {
      console.warn('Agreement signing unavailable. Check the HTTPS origin and port 3013. Using local preview.')
    }
  } else if (config.preview && env.AGREEMENT_WIFI_IP) {
    try {
      const { startWifiSigning } = await import('./wifi.js')
      config.agreementOrigin = await startWifiSigning(transfers, env, port)
    } catch {
      console.warn('Wi-Fi signing unavailable. Check the address and certificate. Using local preview.')
    }
  }
  return staffRoutes(transfers, env)
}
