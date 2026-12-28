import assert from 'node:assert/strict'
import { once } from 'node:events'
import { chromium } from 'playwright-core'
import { message } from '../../backend/signing/mail.js'
import { publicSite } from '../../backend/signing/public.js'
import { reportView } from '../../frontend/src/signing/reportView.js'
import { warrantyVersion } from '../../frontend/src/warrantyTerms.js'
import { consent } from '../../frontend/src/signing/consent.js'
import { unverifiedAmc, amcConsent } from '../../frontend/src/amcCoverage.js'
import { original } from './amcPages.mjs'

const ticket = {
  id: 'iTSS2026-2027/0050SE',
  name: 'Arjun Systems',
  contact: 'Arjun Kumar',
  email: 'example@example.invalid',
  issue: 'Scanner not responding',
}
const report = {
  serviceType: 'On-Call Service',
  product: 'HP LaserJet Pro MFP',
  action: 'Reconnected scanner cable',
}
const expiresAt = new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString()
const sender = 'demo@example.invalid'
const review = (type) =>
  reportView(
    ticket,
    { ...report, serviceType: type, ...(type === 'Warranty' && { warrantyVersion }),
      ...(type === 'Annual Maintenance Contract' && { amc: { ...unverifiedAmc(), number: 'AMC-123' } }) },
    {},
  )
const config = {}
const app = publicSite(
  {
    customer: async (_, token) => ({
      snapshot: review(token.startsWith('W') ? 'Warranty' : token.startsWith('A') ? 'Annual Maintenance Contract' : 'On-Call Service'),
      consent,
      expiresAt,
    }),
  },
  config,
  process.env.ITECH_TEST_SIGNING_ROOT,
)
let server
if (process.env.ITECH_TEST_WORKER === '1') {
  const { freePort } = await import('./stage.mjs')
  const { serveWorker } = await import('./localWorker.mjs')
  config.origin = 'http://127.0.0.1:' + await freePort()
  server = await serveWorker(app, config.origin, true)
} else {
  server = app.listen(0, '127.0.0.1')
  await once(server, 'listening')
  config.origin = 'http://127.0.0.1:' + server.address().port
}
const url = config.origin + '/sign/#' + 'S'.repeat(43)
const capture = async (page, name) => {
  if (process.env.P6_SCREEN)
    await page.screenshot({ path: process.env.P6_SCREEN + name + '.png', fullPage: true })
}
const fit = async (page) => {
  assert.deepEqual(
    await page.evaluate(() =>
      [
        document.documentElement,
        ...document.querySelectorAll(
          '.signing-terms,ol,li,.review-card,.review-panel,.review-terms,.review-identity,.review-actions,table',
        ),
      ]
        .filter((el) => el.scrollWidth > el.clientWidth + 1)
        .map((el) => el.className || el.tagName),
    ),
    [],
  )
}
try {
  for (const type of ['On-Call Service', 'Service request', 'Warranty', 'Annual Maintenance Contract']) {
    const snapshot = review(type)
    for (const remote of [false, true]) {
      const mail = remote
        ? message({ ...snapshot, expiresAt }, url, sender)
        : message({ reportNotification: ticket, report: snapshot.report }, undefined, sender)
      for (const body of [mail.html, mail.text]) {
        assert.doesNotMatch(body, /Ticket ID/i)
        if (remote || type === 'On-Call Service' || type === 'Service request') {
          assert.ok(body.includes('Ticket Number') && body.includes(ticket.id))
        }
        assert.equal(
          body.includes('Minimum service charge'),
          ['On-Call Service', 'Service request'].includes(type),
        )
        assert.equal(body.includes(url), remote)
      }
      assert.equal(Boolean(mail.attachments), type === 'Warranty' || Boolean(snapshot.report.amc))
      if (snapshot.report.amc) {
        assert.deepEqual(mail.attachments[0].content, original)
        assert.match(mail.text, /AMC-123/)
        assert.match(mail.html, /does not create or renew a contract/)
      }
    }
  }
  const browser = await chromium.launch({
    channel: 'chrome',
    args: [
      '--disable-background-networking',
      '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1',
    ],
  })
  try {
    const page = await browser.newPage({ viewport: { width: 540, height: 1040 } })
    page.setDefaultTimeout(6000)
    page.on('pageerror', (error) => console.log(error.message))
    const email = message({ ticket, report, expiresAt }, url, sender)
    await page.setContent(email.html)
    await capture(page, 'mail')
    await page.setViewportSize({ width: 320, height: 690 })
    await fit(page)
    await page.getByRole('link', { name: /Review and Sign/ }).click()
    await page.getByText('Review Service Report').click()
    await page.getByLabel('Customer full name').fill(ticket.contact)
    const open = async () => {
      const opened = page.context().waitForEvent('page', { timeout: 6000 })
      await page.locator('.review-terms').click()
      const terms = await opened
      await terms.locator('.signing-terms li').first().waitFor()
      return terms
    }
    const terms = await open()
    assert.equal(await terms.locator('li').count(), 12)
    for (const width of [320, 390, 540, 900]) {
      for (const p of [page, terms]) {
        await p.setViewportSize({ width, height: 1040 })
        await fit(p)
      }
      if (width === 540) {
        await capture(page, 'review')
        await capture(terms, 'terms')
      }
    }
    const closed = terms.waitForEvent('close', { timeout: 6000 })
    await Promise.race([closed, terms.getByRole('button', { name: 'Close', exact: true }).click()])
    await closed
    await page.goto(config.origin + '/sign/#' + 'W'.repeat(43))
    await page.getByText('Review Service Report').click()
    const warranty = await open()
    await warranty.getByRole('heading', { name: 'Warranty Terms and Conditions' }).waitFor()
    assert.equal(await warranty.locator('li').count(), 22)
    await warranty.getByRole('button', { name: 'Acceptance of Terms & Conditions' }).click()
    await warranty.getByText(/The customer's signature/).waitFor()
    await page.goto(config.origin + '/sign/#' + 'A'.repeat(43))
    await page.getByText('Review Service Report').click()
    await page.getByText(amcConsent, { exact: true }).waitFor()
    await page.getByText('Click here to read AMC Terms and Conditions').waitFor()
    const amc = await open()
    await amc.getByRole('heading', { name: 'AMC Terms and Conditions' }).waitFor()
    assert.equal(await amc.locator('li').count(), 27)
    await amc.getByRole('button', { name: 'Acceptance of Terms & Conditions' }).click()
    await amc.getByText(/The customer's signature/).waitFor()
    for (const width of [320, 390, 900]) {
      for (const p of [page, amc]) {
        await p.setViewportSize({ width, height: 768 })
        await fit(p)
      }
    }
    console.log('PASS AMC signing, email attachments, acknowledgement and 27 clauses')
    console.log(
      'PASS service and warranty tabs, on-call notices, AMC and warranty exclusions, 320–900px layout',
    )
  } finally {
    await browser.close()
  }
} finally {
  server.closeAllConnections?.()
  server.close()
}
