import { once } from 'node:events'
import { readFile } from 'node:fs/promises'
import { createServer as createHttpServer } from 'node:http'
import { createServer as createHttpsServer } from 'node:https'
import { BlockList, isIPv4 } from 'node:net'
import { networkInterfaces } from 'node:os'
import { publicSite } from './public.js'

function wifiAddress(env) {
  const ip = env.AGREEMENT_WIFI_IP
  if (!isIPv4(ip) || !/^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(ip)) return
  return networkInterfaces()[env.AGREEMENT_WIFI_INTERFACE]?.find(
    address => !address.internal && address.address === ip && address.cidr,
  )
}

// Serve only ticket agreements on the selected adapter. The existing loopback
// listener continues handling local reports and the staff portal stays private.
export async function startWifiSigning(transfers, env, port) {
  const wifi = wifiAddress(env)
  if (!wifi) throw new Error('Signing Wi-Fi address unavailable')
  const { address, cidr } = wifi
  const allowed = new BlockList()
  allowed.addSubnet(address, Math.max(24, Number(cidr.split('/')[1])))
  const host = address + ':' + port
  const httpTest = env.AGREEMENT_WIFI_HTTP_TEST === 'true'
  const origin = (httpTest ? 'http://' : 'https://') + host
  const site = publicSite({
    customer: (action, token, input) => transfers.customer(action, token, input, true),
  }, { origin })
  function handleRequest(req, res) {
    if (req.headers.host !== host || !allowed.check(req.socket.remoteAddress)) {
      res.writeHead(403).end()
      return
    }
    site(req, res)
  }

  const server = httpTest
    ? createHttpServer(handleRequest)
    : createHttpsServer({
        pfx: await readFile(new URL('../agreement-wifi.pfx', import.meta.url)),
        passphrase: env.AGREEMENT_WIFI_PFX_PASS,
        minVersion: 'TLSv1.2',
      }, handleRequest)
  server.listen(port, address)
  await once(server, 'listening')
  const currentOrigin = () => server.listening && wifiAddress(env)?.cidr === cidr ? origin : null
  currentOrigin.close = () => server.close()
  return currentOrigin
}
