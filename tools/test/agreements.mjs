import assert from 'node:assert/strict'
import { serviceReportTerms } from '../../frontend/src/serviceReportTerms.js'
import { serviceTerms } from '../../frontend/src/serviceTerms.js'
import { reportLinks } from '../../backend/signing/reportLinks.js'
import { liveTransfers } from '../../backend/signing/store.js'
import { publicSite } from '../../backend/signing/public.js'
import { staffRoutes } from '../../backend/signing/staff.js'
import { signingConfig } from '../../backend/signing/validation.js'

export async function localSigning(serve, pool) {
  let transfers
  const site = await serve((origin) => {
    const config = signingConfig({ PUBLIC_APP_URL: origin, SIGNING_LOCAL_ONLY: 'true' })
    transfers = liveTransfers(pool, config)
    const customer = (action, token, input) => token?.startsWith('report.')
      ? reportLinks(pool).customer(action, token.slice('report.'.length), input)
      : transfers.customer(action, token, input)
    return publicSite({ customer }, config, process.env.ITECH_TEST_SIGNING_ROOT)
  }, { signing: true })
  const signing = origin => staffRoutes(transfers, {
    SIGNING_STAFF_ORIGIN: origin,
    PUBLIC_APP_URL: site.origin,
    SIGNING_LOCAL_ONLY: 'true',
  })
  signing.customerOrigin = site.origin
  return signing
}

// Capture only synthetic invitations. The browser never receives the raw customer link.
export async function captureReportEmail(pool, page, section, action = 'Send Email') {
  const path = '**/api/signatures/report-link'
  let token
  const intercept = async route => {
    const body = route.request().postDataJSON()
    if (body.action !== 'send') return route.continue()
    const result = await reportLinks(pool).invite(body.ticketId, body.version, body.snapshot,
      'https://sign.example.test', async (_, url) => { token = new URL(url).hash.slice(1) })
    await route.fulfill({ json: result })
  }
  await page.route(path, intercept)
  try {
    const replied = page.waitForResponse(r => r.url().endsWith('/signatures/report-link') &&
      r.request().postDataJSON().action === 'send')
    await section.getByRole('button', { name: action, exact: true }).click()
    assert.equal((await replied).status(), 200)
    await section.getByText('Email Sent', { exact: true }).waitFor()
    return token
  } finally {
    await page.unroute(path, intercept)
  }
}

function post(origin, path, data) {
  return fetch(origin + path, {
    method: 'POST',
    headers: {
      origin, 'Content-Type': 'application/json',
      'X-Signing-Intent': 'staff', 'Sec-Fetch-Site': 'same-origin',
    },
    body: JSON.stringify(data),
    signal: AbortSignal.timeout(16000),
  })
}

// Exercise the real two-listener protocol with a synthetic stroke and no mail client.
export async function approve(origin, draft, customerOrigin, verify = false) {
  const staff = (path, data) => post(origin, '/api/signatures/' + path, data)
  const response = await staff('agreement', { draft })
  if (!response.ok) throw Error(await response.text())
  const reader = response.body.pipeThrough(new TextDecoderStream()).getReader()
  let buffer = ''
  async function next() {
    while (true) {
      if (!buffer.includes('\n')) {
        const chunk = await reader.read()
        assert.ok(!chunk.done)
        buffer += chunk.value
      } else {
        const end = buffer.indexOf('\n')
        const line = buffer.slice(0, end)
        buffer = buffer.slice(end + 1)
        if (line) return JSON.parse(line)
      }
    }
  }
  const link = await next()
  assert.equal(link.type, 'ready')
  const site = customerOrigin ?? link.origin
  assert.ok(site.startsWith('http://127.0.0.1:'))
  const send = (action, fields) => post(site, '/sign/' + action, { token: link.token, ...fields })
  const signature = { name: 'Test Customer', consent: true, strokes: [[[10, 40], [70, 90]]] }
  if (verify) {
    const email = await staff('agreement-email', { id: link.id, token: link.token })
    assert.equal(email.status, 409)
    assert.match((await email.json()).error, /SMTP|HTTPS/)
    assert.equal((await send('sign', signature)).status, 400)
    assert.equal((await post(origin, '/api/tickets', { ...draft, agreement: null })).status, 403)
    assert.equal((await post(origin, '/api/tickets', { ...draft, agreement: link.token })).status, 403)
  }
  const review = await send('review')
  assert.equal(review.status, 200)
  const { summary, consent } = await review.json()
  assert.deepEqual(summary.terms, serviceTerms)
  assert.match(consent, /agree to the Service Terms and Conditions/)
  assert.match(consent, /save my signature/)
  assert.equal(summary.name, draft.name ?? '')
  assert.ok(!('department' in summary || 'priority' in summary || 'email' in summary))
  assert.equal((await next()).type, 'viewed')
  if (verify) {
    assert.equal((await send('sign', { ...signature, consent: false })).status, 400)
    assert.equal((await send('sign', { ...signature, strokes: [] })).status, 400)
  }
  const responsePending = send('sign', signature)
  const event = await next()
  assert.deepEqual(Object.keys(event).sort(), ['nonce', 'type'])
  assert.equal(event.type, 'agreement')
  assert.equal((await staff('ack', { id: link.id, nonce: event.nonce })).status, 204)
  assert.equal((await responsePending).status, 200)
  const approved = await next()
  assert.equal(approved.type, 'approved')
  assert.deepEqual(Object.keys(approved).sort(), ['proof', 'type'])
  if (verify) {
    assert.equal((await send('sign', signature)).status, 410)
    assert.equal((await send('review')).status, 410)
  }
  return approved.proof
}

export async function checkSigningTerms(review, report = false) {
  const link = review.getByRole('link', { name: 'Click Here to Read Terms and Conditions' })
  const page = link.page()
  const opened = page.context().waitForEvent('page', { timeout: 7000 })
  await link.click()
  const terms = await opened
  terms.setDefaultTimeout(6000)
  await terms.getByRole('heading', { name: 'Service Terms and Conditions' }).waitFor()
  const url = new URL(terms.url())
  assert.equal(url.search, '?terms=service')
  assert.equal(url.hash, report ? '#report' : '')
  assert.ok(await terms.evaluate(() => !window.opener && !document.referrer && document.documentElement.scrollWidth <= innerWidth))
  const list = terms.locator('.signing-terms li')
  const clauses = report ? serviceReportTerms : serviceTerms
  assert.equal(await list.count(), clauses.length)
  for (const [index, clause] of clauses.entries()) {
    const row = list.nth(index)
    const button = row.getByRole('button', { name: clause.title, exact: true })
    if (index) await button.click()
    await row.locator('p').waitFor()
    assert.equal(await row.locator('p').innerText(), clause.description)
    assert.equal(await list.locator('p:visible').count(), 1)
  }
  const closed = terms.waitForEvent('close')
  // Chrome may close the tab before Playwright receives the click response.
  await Promise.race([closed, terms.getByRole('button', { name: 'Back to signing' }).click()])
  await closed
  await page.bringToFront()
}

async function checkTicketTerms(review) {
  await checkSigningTerms(review)
  const consent = review.getByRole('checkbox', { name: /agree to the Service Terms and Conditions/ })
  assert.equal(await consent.isChecked(), false)
  assert.equal(await consent.getAttribute('required'), '')
}

async function checkTicketAmounts(form, review) {
  for (const label of ['Approximate service charge (₹)', 'Advance amount (₹)']) {
    const value = await form.getByLabel(label, { exact: true }).inputValue()
    const term = review.getByText(label, { exact: true })
    if (value) {
      await term.waitFor()
      assert.equal(await term.locator('..').locator('dd').innerText(), Number(value).toFixed(2))
    } else {
      assert.equal(await term.count(), 0)
    }
  }
}

export async function approveForm(page, form, correction = false) {
  const create = form.getByRole('button', { name: 'Create ticket' })
  assert.ok(await create.isEnabled())
  const recipient = form.getByLabel('Acknowledge email')
  const email = form.getByLabel('Email ID', { exact: true })
  const original = await email.inputValue()
  assert.equal(await recipient.inputValue(), original)
  await recipient.fill('alternate@example.test')
  assert.equal(await email.inputValue(), original)
  await form.getByRole('button', { name: 'Send email' }).click()
  const preview = form.getByText('Open local preview')
  await preview.waitFor()
  const opened = page.context().waitForEvent('page')
  await preview.click()
  const signer = await opened
  signer.setDefaultTimeout(6000)
  try {
    await signer.getByText('Review ticket', { exact: true }).click()
    await signer.getByText(/Hello .*please review/).waitFor()
    await signer.getByText(/signature will be saved with it/).waitFor()
    await signer.getByRole('checkbox', { name: /save my signature/ }).waitFor()
    await checkTicketTerms(signer)
    await checkTicketAmounts(form, signer)
    if (correction) {
      await signer.getByText('Request Correction').click()
      await signer.getByLabel('Correction reason').fill('Change requested')
      await signer.getByText('Submit request').click()
      await form.getByText(/Correction requested.*Change requested/).waitFor()
      assert.ok(await create.isEnabled())
      return
    }
    await signer.getByLabel('Customer full name').fill('Test Customer')
    await signer.getByRole('checkbox').check()
    const canvas = signer.locator('canvas')
    await canvas.scrollIntoViewIfNeeded()
    const box = await canvas.boundingBox()
    await signer.mouse.move(box.x + 20, box.y + 18)
    await signer.mouse.down()
    await signer.mouse.move(box.x + 110, box.y + 55, { steps: 8 })
    await signer.mouse.up()
    await signer.getByText('Submit Signature', { exact: true }).click()
    assert.ok(await create.isDisabled())
    await signer.getByText('Confirm signature').click()
    await signer.getByText(/You approved the request/).waitFor()
    await form.getByText(/Customer agreed/).waitFor()
    assert.ok(await create.isEnabled())
    assert.ok(await form.evaluate(el => el.scrollWidth <= el.clientWidth))
  } finally {
    await signer.close()
  }
}

export async function approveOnDevice(page, form) {
  const open = form.getByRole('button', { name: 'Sign on Device' })
  const create = form.getByRole('button', { name: 'Create ticket' })
  const dialog = page.locator('dialog.device-review')
  assert.ok(await create.isEnabled())
  await open.click()
  await dialog.getByText('Customer acknowledgement', { exact: true }).waitFor()
  await dialog.getByText('On-Call Service', { exact: true }).first().waitFor()
  await checkTicketTerms(dialog)
  await checkTicketAmounts(form, dialog)
  await dialog.getByRole('button', { name: 'Close' }).click()
  await dialog.waitFor({ state: 'detached' })
  assert.ok(await create.isEnabled())
  await open.click()
  await dialog.getByText('Request Correction').click()
  await dialog.getByLabel('Correction reason').fill('Please revise')
  await dialog.getByText('Submit request').click()
  await form.getByText(/Correction requested.*Please revise/).waitFor()
  assert.ok(await create.isEnabled())
  await open.click()
  await dialog.getByLabel('Customer full name').fill('Device Customer')
  await dialog.getByRole('checkbox', { name: /save my signature/ }).check()
  await dialog.getByText('Submit Signature').click()
  await dialog.getByText('Draw your signature before submitting.').waitFor()
  const canvas = dialog.locator('canvas')
  await canvas.scrollIntoViewIfNeeded()
  const box = await canvas.boundingBox()
  await page.mouse.move(box.x + 15, box.y + 15)
  await page.mouse.down()
  await page.mouse.move(box.x + 120, box.y + 52, { steps: 12 })
  await page.mouse.up()
  await dialog.getByText('Submit Signature').click()
  assert.ok(await create.isDisabled())
  await dialog.getByText('Confirm signature').click()
  await dialog.waitFor({ state: 'detached' })
  await form.getByText(/Customer agreed/).waitFor()
  assert.ok(await create.isEnabled())
  console.log('PASS on-device ticket review, cancellation, correction, empty signature and approval')
}
