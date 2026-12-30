import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { chromium } from 'playwright-core'
import { getDocument } from '../../frontend/node_modules/pdfjs-dist/legacy/build/pdf.mjs'
import { capturePdf, stage } from './stage.mjs'
import { publicSite } from '../../backend/signing/public.js'
import { warrantyTerms, warrantyVersion } from '../../frontend/src/warrantyTerms.js'
import { digest } from '../../backend/signing/validation.js'
import { snapshotOf } from '../../backend/signing/snapshot.js'
import { preparePdf } from '../../backend/signing/pdf.js'
import { message } from '../../backend/signing/mail.js'

const original = readFileSync('../backend/warrantyTerms.pdf')
assert.equal(digest(original).toString('hex'), warrantyVersion)
async function pages(bytes) {
  const pdf = await getDocument({ data: new Uint8Array(bytes), verbosity: 0 }).promise
  const texts = []
  for (let i = 1; i <= pdf.numPages; i++) {
    const page = await pdf.getPage(i)
    texts.push(
      (await page.getTextContent()).items
        .map((i) => i.str)
        .join(' ')
        .replace(/\s+/g, ' ')
        .trim(),
    )
  }
  return texts
}
const terms = await pages(original)
const report = {
  date: '2026-12-28',
  serial: 'SR-12',
  serviceType: 'Warranty',
  product: 'LaserJet',
  action: 'Checked',
  recommendation: 'Tested',
  engineer: 'R. Kadhirvelan',
  otherEngineer: '',
  charges: '0',
  includeGST: false,
}
const ticket = {
  id: 'TEST',
  name: 'Test',
  email: 'test@example.invalid',
  issue: 'Print',
  address: 'Test',
  advanceAmount: '0',
}
const legacy = snapshotOf({ ...ticket, details: report })
assert.equal(legacy.snapshot.terms[0].title, 'Service Visit Charges')
const { snapshot } = snapshotOf({ ...ticket, details: { ...report, warrantyVersion } })
assert.deepEqual(snapshot.terms, warrantyTerms)
const reportMail = message(
  { ...snapshot, expiresAt: new Date().toISOString() },
  'https://sign.example.invalid',
  'sender@example.invalid',
)
assert.deepEqual(reportMail.attachments[0].content, original)
const [reportBody, ...reportTerms] = await pages((await preparePdf(snapshot)).pdf)
assert.match(reportBody, /Refer to the Warranty Terms and Conditions/)
assert.equal(reportTerms.length, 1)
const [reportText] = reportTerms
assert.match(reportText, /Warranty Terms and Conditions/i)
// PDF.js separates the text runs immediately after hyphens in justified lines.
const normalized = reportText.replace(/-\s+/g, '-').replace(/\b\d+\. /g, '')
for (const { title, description } of warrantyTerms) {
  assert.ok(normalized.includes(title + ': ' + description), title)
}
console.log('PASS warranty report, signing snapshot, attachment, PDF and legacy report terms')
assert.equal(terms.length, 3)
assert.equal(warrantyTerms.length, 22)
assert.equal(
  terms.join(' ').split('1. Warranty Verification')[1],
  warrantyTerms
    .map(({ title, description }, i) => i + 1 + '. ' + title + ' ' + description)
    .join(' ')
    .slice('1. Warranty Verification'.length),
)
Object.assign(process.env, {
  AGREEMENT_SMTP_HOST: 'invalid.test',
  AGREEMENT_SMTP_USER: 'sender@example.invalid',
  AGREEMENT_SMTP_PASS: 'unused',
})
const json = { 'Content-Type': 'application/json' }
const ink = {
  name: 'Demo Customer',
  consent: true,
  strokes: [
    [
      [30, 50],
      [80, 120],
      [160, 100],
    ],
  ],
}
const button = (el, name) => el.getByRole('button', { name, exact: true })
async function draw(page) {
  await page.locator('.warranty-ack input[type=checkbox]').check()
  await button(page, 'Sign on Device').filter({ visible: true }).last().click()
  const canvas = page.locator('.warranty-ack canvas')
  await canvas.scrollIntoViewIfNeeded()
  const box = await canvas.boundingBox()
  await page.mouse.move(box.x + 20, box.y + 35)
  await page.mouse.down()
  await page.mouse.move(box.x + 100, box.y + 18, { steps: 10 })
  await page.mouse.move(box.x + 180, box.y + 44, { steps: 10 })
  await page.mouse.up()
  await button(page, 'Confirm signature').click()
}
await stage(async ({ admin, host, serve, hostPool }) => {
  assert.equal((await admin.query('SELECT DATABASE() db'))[0][0].db, 'synthetic')
  const app = host.before(hostPool, {})
  const outbox = [],
    sent = []
  app.locals.warrantyTransport = async (_, mail) => outbox.push(mail)
  app.locals.sendReceipt = async (receipt, bytes) => sent.push({ receipt, bytes })
  const { origin } = await serve(() => app)
  const signing = await serve((origin) =>
    publicSite({}, { origin, warranty: app.locals.warranty }, process.env.ITECH_TEST_SIGNING_ROOT),
    { signing: true })
  const ids = [50, 51, 52].map((i) => 'iTSS2026-2027/00' + i + 'SE')
  await admin.query(
    'INSERT INTO tickets (id,customer,name,contact,mobile,email,address,department,priority,requestType,product,brand,model,issue,date,status,invoiceDate) VALUES ?',
    [
      ids.map((id, i) => [
        id,
        'Test' + i,
        'Arjun Systems',
        'Arjun Kumar',
        '9000000000',
        'demo@example.invalid',
        'Chennai',
        'IT',
        'Normal',
        'Warranty',
        'LaserJet Pro MFP',
        'HP',
        'M126nw',
        'Scanner issue',
        new Date(),
        'Pending',
        '2026-08-12',
      ]),
    ],
  )
  const path = (i) => origin + '/api/tickets/' + encodeURIComponent(ids[i]) + '/receipt'
  const read = (i) => fetch(path(i)).then((r) => r.json())
  const put = async (i, action, fields = {}) =>
    fetch(path(i) + (['invite', 'revoke'].includes(action) ? '/warranty' : ''), {
      method: ['invite', 'revoke'].includes(action) ? 'POST' : 'PUT',
      headers: json,
      body: JSON.stringify({ revision: (await read(i)).revision, action, ...fields }),
    })
  for (const i of [0, 1, 2]) {
    const receipt = (await read(i)).receipt
    const res = await put(i, 'save', {
      items: [{ ...receipt.items[0], serial: 'CNB8421276' }],
      engineer: 'Demo Engineer',
      whatsapp: '',
    })
    assert.equal(res.status, 200)
  }
  assert.equal((await put(0, 'invite')).status, 409)
  assert.equal((await put(0, 'sign', { ...ink, role: 'customer' })).status, 409)
  assert.equal(outbox.length, 0)
  const browser = await chromium.launch({
    channel: 'chrome',
    args: [
      '--disable-background-networking',
      '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1',
    ],
  })
  try {
    const page = await browser.newPage({ viewport: { width: 1536, height: 1024 } })
    page.setDefaultTimeout(8000)
    page.on('pageerror', (e) => console.log(e.message))
    page.on('dialog', (dialog) => dialog.accept())
    const open = async (i) => {
      await page.goto(origin + '/#tickets')
      await page
        .getByLabel('Actions for ticket ' + ids[i], { exact: true })
        .first()
        .click()
      await page.getByText('View Tickets', { exact: true }).filter({ visible: true }).first().click()
      await button(page, 'Product Receipt').click()
    }
    await open(0)
    await button(page, 'Warranty Terms & Conditions').click()
    const modal = page.locator('.warranty-dialog')
    assert.equal(await modal.locator('.warranty-list button').count(), 22)
    if (process.env.P5_SCREEN) await page.screenshot({ path: process.env.P5_SCREEN + 'warranty.png' })
    await button(modal, 'Send Email').click()
    await modal.getByText(/Remote signing needs a dedicated HTTPS address/).waitFor()
    assert.equal(outbox.length, 0)
    app.locals.warranty.origin = () => 'https://sign.example.invalid'
    for (const width of [320, 390, 768, 1024, 1366]) {
      await page.setViewportSize({ width, height: 768 })
      const overflow = await modal.evaluate((el) =>
        [
          el,
          ...el.querySelectorAll(
            '.warranty-body,.warranty-columns,.warranty-list,.warranty-ack,.warranty-footer,.warranty-summary,.warranty-left',
          ),
        ]
          .filter((n) => n.scrollWidth > n.clientWidth + 1)
          .map((n) => n.className),
      )
      assert.deepEqual(overflow, [], 'overflow ' + width + ' ' + overflow.join(','))
    }
    await modal.locator('.warranty-list button').last().click()
    await modal.getByText(/The customer's signature/).waitFor()
    await draw(page)
    await modal.waitFor({ state: 'hidden' })
    assert.equal((await read(0)).receipt.customerInk.channel, 'device')
    console.log('PASS PDF text, consent, missing host, device signature and responsive borders')
    await page.reload()
    await open(1)
    await button(page, 'Send Email').click()
    await button(page, 'Cancel email request').waitFor()
    const pending = await read(1)
    assert.ok(pending.pendingUntil && !pending.invitation)
    const link = outbox[0].text.match(/https:\/\/sign\.example\.invalid\S+/)[0]
    const token = link.split('#warranty.')[1]
    assert.ok(token)
    assert.equal(outbox[0].to, 'demo@example.invalid')
    const attachment = outbox[0].attachments[0].content
    assert.deepEqual(await pages(attachment), [terms.join(' ')])
    assert.deepEqual(attachment, Buffer.from(await (await fetch(signing.origin + '/sign/warranty-terms.pdf')).arrayBuffer()))
    const publicPost = (action, data, from = signing.origin) =>
      fetch(signing.origin + '/sign/warranty/' + action, {
        method: 'POST',
        headers: { ...json, origin: from },
        body: JSON.stringify({ token, ...data }),
      })
    assert.equal((await publicPost('review', {}, origin)).status, 403)
    assert.equal(
      (await publicPost('review', { token: token.slice(0, -1) + (token.endsWith('x') ? 'y' : 'x') }))
        .status,
      410,
    )
    assert.equal((await publicPost('sign', { ...ink, warrantyVersion, role: 'engineer' })).status, 400)
    assert.equal((await publicPost('sign', { ...ink, warrantyVersion, consent: false })).status, 400)
    assert.equal((await put(1, 'sign', { ...ink, role: 'engineer' })).status, 200)
    const review = await (await publicPost('review', {})).json()
    assert.ok(!review.engineerInk && !review.customer.email && review.number === pending.receipt.number)
    const customer = await browser.newPage({ viewport: { width: 390, height: 810 } })
    customer.setDefaultTimeout(8000)
    customer.on('pageerror', (e) => console.log(e.message))
    await customer.goto(link.replace('https://sign.example.invalid', signing.origin))
    await customer.locator('.warranty-ack').waitFor()
    assert.equal(customer.url(), signing.origin + '/sign')
    assert.equal(
      await customer.locator('.warranty-body').evaluate((el) => el.scrollWidth <= el.clientWidth + 1),
      true,
    )
    if (process.env.P5_SCREEN) await customer.screenshot({ path: process.env.P5_SCREEN + 'remote.png' })
    await draw(customer)
    await customer.getByText(/has been saved/).waitFor()
    await page
      .getByText(/Email sent/)
      .first()
      .waitFor({ timeout: 13000 })
    const final = await read(1)
    assert.equal(final.receipt.customerInk.channel, 'email')
    assert.equal(final.receipt.customerInk.warrantyVersion, warrantyVersion)
    assert.equal((await publicPost('sign', { ...ink, warrantyVersion })).status, 410)
    assert.equal(sent.length, 1)
    const pdf = Buffer.from(
      await (await fetch(path(1) + '/pdf?revision=' + final.revision)).arrayBuffer(),
    )
    capturePdf('receipt-warranty', pdf)
    assert.deepEqual(pdf, sent[0].bytes)
    assert.deepEqual((await pages(pdf)).slice(1), [terms.join(' ')])
    console.log(
      'PASS emailed invitation, private review, signature return, staff refresh, automatic final signed PDF and replay rejection',
    )
    await put(2, 'invite')
    const lastToken = () => outbox.at(-1).text.split('#warranty.')[1].split(/\s/)[0]
    await put(2, 'revoke')
    assert.equal((await publicPost('review', { token: lastToken() })).status, 410)
    await put(2, 'invite')
    await admin.execute(
      "UPDATE product_receipts SET details=JSON_SET(details,'$.invitation.expiresAt','2001-01-01') WHERE ticketId=?",
      [ids[2]],
    )
    assert.equal((await publicPost('review', { token: lastToken() })).status, 410)
    await admin.execute(
      "UPDATE product_receipts SET details=JSON_REMOVE(details,'$.warrantyVersion') WHERE ticketId=?",
      [ids[0]],
    )
    assert.ok(!(await read(0)).receipt.warrantyVersion)
    console.log('PASS cancellation, expiry and no retroactive change to earlier signatures')
    await page.reload()
    await open(2)
    await button(page, 'Send Email').click()
    await button(page, 'Cancel email request').waitFor()
    await button(page, 'Sign on Device').last().click()
    const pad = page.locator('.engineer-pad')
    const canvas = pad.locator('canvas')
    await canvas.scrollIntoViewIfNeeded()
    const box = await canvas.boundingBox()
    await page.mouse.move(box.x + 20, box.y + 35)
    await page.mouse.down()
    await page.mouse.move(box.x + 100, box.y + 18, { steps: 10 })
    await page.mouse.up()
    await publicPost('review', { token: lastToken() })
    assert.equal((await publicPost('sign', { token: lastToken(), ...ink, warrantyVersion })).status, 200)
    await pad.getByText(/Confirming will automatically email/).waitFor({ timeout: 11000 })
    await pad.getByRole('checkbox').last().check()
    await button(pad, 'Confirm signature').click()
    await pad.waitFor({ state: 'hidden' })
    assert.ok((await read(2)).delivery.automatic)
    assert.equal(sent.length, 2)
    console.log('PASS incoming customer signature preserves an in-progress engineer drawing')
  } finally {
    await browser.close()
  }
})
