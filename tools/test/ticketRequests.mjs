import { capturePdf, stage } from './stage.mjs'
import { chromium } from 'playwright-core'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { getDocument } from '../../frontend/node_modules/pdfjs-dist/legacy/build/pdf.mjs'
import { warrantyTerms, warrantyVersion } from '../../frontend/src/warrantyTerms.js'
import { checkAmcPdf } from './amcPages.mjs'

function checkNumber(id, sequence, suffix) {
  const [year, month] = new Date().toLocaleDateString('sv-SE', { timeZone: 'Asia/Kolkata' }).split('-').map(Number)
  const start = month < 4 ? year - 1 : year
  assert.equal(id, 'iTSS' + start + '-' + (start + 1) + '/' + String(sequence).padStart(4, '0') + suffix)
}

async function checkBadge(badge, status) {
  await badge.waitFor()
  assert.equal(await badge.innerText(), status)
  const background = await badge.evaluate(async el => {
    await Promise.all(el.getAnimations().filter(a => a instanceof CSSTransition).map(a => a.finished))
    return getComputedStyle(el).backgroundColor
  })
  assert.equal(background, status === 'Pending' ? 'rgb(107, 43, 166)' : 'rgb(7, 86, 62)')
}

async function checkNumberColumn(table, pending) {
  const header = table.getByRole('columnheader', { name: 'Ticket Number', exact: true })
  await header.waitFor()
  for (const width of [1440, 1080, 900, 768, 360]) {
    await table.page().setViewportSize({ width, height: 800 })
    await checkBadge(pending, 'Pending')
    assert.ok(await header.evaluate(cell => {
      // On mobile the app switches to cards and hides the table heading.
      if (getComputedStyle(cell.closest('thead')).position === 'absolute') return true
      return cell.scrollWidth <= cell.clientWidth + 1 && cell.scrollHeight <= cell.clientHeight + 1
    }), 'Ticket Number heading overflow at ' + width)
  }
  await table.page().setViewportSize({ width: 1440, height: 800 })
}

async function checkStatus(entry, status) {
  await entry.page().mouse.move(1, 1)
  await checkBadge(entry.locator('summary .history-status[data-status="' + status + '"]'), status)
  await checkBadge(entry.locator('.oc-status button[aria-pressed=true]'), status)
  const reopen = entry.getByRole('button', { name: 'Job Reopen' })
  assert.equal(await reopen.isEnabled(), status === 'Completed')
}

async function checkDocuments(view, type) {
  const service = !['Sales', 'Project'].includes(type)
  const docs = view.locator('.oc-docs')
  const labels = [
    ...(type.includes('AMC') ? ['AMC Contract'] : []),
    ...(service ? ['Service Report', 'Product Receipt'] : []), 'Quotation', 'Delivery Challan',
  ]
  assert.deepEqual(await docs.locator('button').allTextContents(), labels)
  for (const name of labels) {
    const action = docs.getByRole('button', { name, exact: true })
    assert.ok(await action.isVisible(), type + ' ' + name)
    assert.ok(await action.isEnabled(), type + ' ' + name)
  }
  for (const name of ['Preview PDF', 'Export PDF', 'Print']) {
    const action = view.getByRole('button', { name, exact: true })
    assert.ok(await action.isVisible() && await action.isEnabled(), type + ' ' + name)
  }
}

async function checkWarrantyPdf(bytes) {
  const task = getDocument({ data: new Uint8Array(bytes), verbosity: 0 })
  try {
    const pdf = await task.promise
    const pages = []
    for (let i = 1; i <= pdf.numPages; i++) {
      const page = await pdf.getPage(i)
      // PDFMake draws each list number after the first line of its clause.
      const words = (await page.getTextContent()).items.map(item => item.str.trim())
      pages.push(words.filter(word => !/^\d+\.$/.test(word)).join(' ').replace(/\s+/g, ' '))
    }
    assert.match(pages[0], /Refer to the Warranty Terms and Conditions/)
    assert.match(pages[1], /Warranty Terms and Conditions/)
    const terms = pages.slice(1).join(' ').replace(/\s/g, '')
    for (const { title, description } of warrantyTerms) {
      assert.ok(terms.includes((title + ':' + description).replace(/\s/g, '')), title)
    }
    assert.doesNotMatch(terms, /ServiceVisitCharges|NoWarrantyonServices/)
  } finally {
    await task.destroy()
  }
}

async function checkLegacyAmc(page, form, origin, admin) {
  const url = origin + '/api/tickets/legacy-amc'
  const get = async () => (await fetch(url)).json()
  const put = async ticket => fetch(url, {
    method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(ticket),
  })
  const edit = async () => {
    await page.reload()
    await page.getByLabel('Actions for ticket legacy-amc', { exact: true }).first().click()
    await page.getByText('Edit', { exact: true }).filter({ visible: true }).first().click()
    await form.waitFor()
  }
  const save = async () => {
    await form.getByText('Save changes', { exact: true }).click()
    await form.waitFor({ state: 'hidden' })
    return get()
  }
  await admin.query(`
    INSERT INTO tickets
      (id, customer, name, contact, mobile, email, address, department, priority, requestType,
       product, brand, model, issue, date)
    VALUES ('legacy-amc', 'C1', 'Sample One', '', '', '', '', '', 'Normal', 'AMC',
            '', '', '', 'Original', DATE_FORMAT(NOW() + INTERVAL 1 DAY, '%Y-%m-%d %H:%i:00'))
  `)
  const original = await get()
  assert.equal(original.amcType, null)
  assert.equal((await put({ ...original, issue: 'API update' })).status, 200)
  await edit()
  const mode = form.locator('[name=amcType]:checked')
  assert.equal(await mode.count(), 0)
  await form.locator('[name=issue]').fill('Issue only')
  const updated = await save()
  assert.equal(updated.issue, 'Issue only')
  assert.equal(updated.amcType, null)
  assert.equal(updated.amcNumber, null)
  assert.equal(updated.amcExpiry, null)
  assert.equal((await put({ ...updated, amcType: 'Existing AMC', amcExpiry: '2027-02-30' })).status, 400)
  assert.equal((await put({ ...updated, amcType: 'Unknown' })).status, 400)
  assert.equal((await put({ ...updated, amcNumber: 'OLD-001', amcExpiry: '2027-03-31' })).status, 200)
  await edit()
  assert.equal(await mode.count(), 0)
  await form.getByText('Existing AMC', { exact: true }).click()
  const classified = await save()
  assert.equal(classified.amcType, 'Existing AMC')
  assert.equal(classified.amcNumber, 'OLD-001')
  assert.equal(classified.amcExpiry, '2027-03-31')
  assert.equal((await put({ ...classified, amcType: null, amcNumber: null, amcExpiry: null })).status, 200)
  const retained = await get()
  assert.equal(retained.amcType, classified.amcType)
  assert.equal(retained.amcNumber, classified.amcNumber)
  assert.equal(retained.amcExpiry, classified.amcExpiry)
  console.log('PASS legacy AMC API and form edits, explicit selection and retained contract details')

  // An explicit Existing AMC selection can be saved without a contract number or expiry.
  assert.equal((await put({ ...retained, amcNumber: '', amcExpiry: '' })).status, 200)
  const optional = await get()
  assert.equal(optional.amcType, 'Existing AMC')
  assert.equal(optional.amcNumber, null)
  assert.equal(optional.amcExpiry, null)
  console.log('PASS optional Existing AMC details and invalid type and date checks')
}

await stage(async ({ admin, host, serve, hostPool }) => {
  assert.equal((await admin.query('SELECT DATABASE() db'))[0][0].db, 'synthetic')
  // Verify explicit inserts on an existing installation with the old default.
  await admin.query("ALTER TABLE tickets MODIFY status ENUM('New','Pending','Completed') NOT NULL DEFAULT 'New'")
  // Simulate approval only in the synthetic host. Do not send mail or request a real signature.
  let reviewed
  const signatures = async (req, res) => {
    if (req.path !== '/agreement') return res.sendStatus(404)
    let body = ''
    for await (const chunk of req) body += chunk
    reviewed = JSON.parse(body).draft
    // The approval stream must stay open until the ticket consumes the proof.
    res.type('application/x-ndjson').write('{"type":"approved","proof":"test-proof"}\n')
  }
  signatures.consumeAgreement = (proof, draft) => {
    assert.equal(proof, 'test-proof')
    assert.deepEqual(draft, reviewed)
    return { strokes: [[[10,20],[40,50]]], signedAt: new Date().toISOString().slice(0,23).replace("T"," "), consentVersion: 1, summaryHash: Buffer.alloc(32) }
  }
  const { origin } = await serve(() => host.before(hostPool, { signatures }))
  await admin.query("INSERT INTO customers (customer,name,contact,mobile,whatsapp,email,address) VALUES ('C1','Sample One','Contact','9999999999','','test@example.test','Address')")
  const browser = await chromium.launch({ channel: 'chrome', args: ['--disable-background-networking','--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1'] })
  try {
    const page = await browser.newPage()
    page.setDefaultTimeout(6000)
    const errors = []
    page.on('pageerror', e => errors.push(e.message))
    page.on('dialog', async d => { console.log(d.message()); await d.accept() })
    const form = page.locator('dialog.ticket-editor[open]')
    const field = name => form.locator('[name="'+name+'"]')
    const issue = 'First line\nSecond line'
    let sequence = 0
    for (const type of ['Sales','Project','Warranty','New AMC','Existing AMC','AMC Renewal']) {
      await page.goto(origin + '/#new-ticket')
      await form.getByLabel('Search customers').fill('Sample One')
      await form.getByLabel('Select customer Sample One').click()
      assert.equal(await field('mobile').inputValue(), '9999999999')
      const service = !['Sales','Project'].includes(type)
      await field('requestType').selectOption(service ? 'Service' : type)
      if (service) await field('serviceType').selectOption(type === 'Warranty' ? type : 'AMC')
      const requirement = '  ' + issue + '\t  \n'
      const expectedIssue = service ? issue : requirement
      await field('issue').fill(requirement)
      if (type === 'Warranty') {
        await field('invoiceDate').fill('2026-12-10')
        await field('invoiceNumber').fill('INV-1')
        await form.getByLabel('Brand',{exact:true}).fill('Dell')
        await form.getByLabel('Product name',{exact:true}).fill('Laptop')
        await form.getByLabel('Model number',{exact:true}).fill('Latitude 5440')
        await form.getByLabel('Serial number').fill('ABC123')
      }
      if (type.includes('AMC')) {
        if (type !== 'New AMC') await form.getByText(type,{exact:true}).click()
        await field('amcNumber').fill('AMC-1')
        if (type === 'New AMC') await field('amcExpiry').fill('2027-03-31')
        else await form.locator('.amc-results button').first().click()
        assert.equal(await field('amcExpiry').inputValue(), '2027-03-31')
      }
      for (const [width,height] of [[320,568],[768,1024],[1440,900]]) {
        await page.setViewportSize({width,height})
        assert.ok(await form.locator('.ticket-fields').evaluate(e => e.scrollWidth <= e.clientWidth + 1),type+' overflow '+width)
      }
      const response = page.waitForResponse(r => r.url().endsWith('/api/tickets') && r.request().method()==='POST')
      await form.getByText('Create ticket',{exact:true}).click()
      const result = await response
      const saved = await result.json()
      assert.equal(result.status(),201,JSON.stringify(saved))
      assert.equal(saved.status, 'Pending')
      assert.equal((await admin.execute('SELECT status FROM tickets WHERE id=?', [saved.id]))[0][0].status, 'Pending')
      checkNumber(saved.id, ++sequence, type === 'Sales' ? 'SA' : type === 'Project' ? 'PR' : 'SE')
      await form.waitFor({state:'hidden'})
      const url = origin+'/api/tickets/'+encodeURIComponent(saved.id)
      const read = await (await fetch(url)).json()
      assert.equal(read.status, 'Pending')
      assert.equal(read.issue,expectedIssue)
      if (type === 'Warranty') {
        assert.equal(read.invoiceDate, '2026-12-10')
        assert.deepEqual(read.products[0].serials,['ABC123'])
      }
      if (type.includes('AMC')) assert.equal(read.amcType,type)
      await page.getByLabel('Actions for ticket '+saved.id,{exact:true}).first().click()
      await page.getByText('Edit',{exact:true}).filter({visible:true}).first().click()
      assert.equal(await field('issue').inputValue(),expectedIssue)
      assert.equal(await form.getAttribute('data-compact-ticket'), 'edit')
      assert.equal(await form.locator('.ticket-request > .requirement').count(),service ? 0 : 1)
      if (type === 'Warranty') {
        assert.equal(await form.locator('.warranty-details input').count(), 6)
        assert.equal(await field('invoiceNumber').inputValue(), 'INV-1')
      }
      if (type.includes('AMC')) {
        assert.equal(await form.locator('[name="amcType"]:checked').inputValue(),type)
        assert.equal(await field('amcNumber').inputValue(),'AMC-1')
        assert.equal(await field('amcExpiry').inputValue(),'2027-03-31')
      }
      for (const [width,height] of [[320,568],[568,320],[621,740],[768,1024],[1024,768],[1080,768],[1440,900]]) {
        await page.setViewportSize({width,height})
        assert.ok(await form.locator('.ticket-fields').evaluate(e => e.scrollWidth <= e.clientWidth + 1),type+' edit overflow '+width)
        assert.equal(await form.locator('.choice-field:visible, .mobile-choice:visible').count(),1)
      }
      const updatedIssue = service ? 'No display when connected to power.' :
        '\n  Please prepare an estimate.\n\n\tInclude delivery, setup and a three-year warranty for all items.  '
      await field('issue').fill(updatedIssue)
      await field('department').fill('IT')
      await field('promisedDay').fill('2027-01-02')
      await field('promisedTime').fill('14:00')
      await form.getByText('Save changes',{exact:true}).click()
      await form.waitFor({state:'hidden'})
      const edited = await (await fetch(url)).json()
      assert.equal(edited.issue,updatedIssue)
      const signing = await fetch(url+'/engineer-signature',{
        method:'PUT',headers:{'Content-Type':'application/json','X-Record-Version':edited.editVersion},
        body:JSON.stringify({action:'sign',revision:null,name:'Sample Engineer',sealed:true,
          strokes:[[[30,110],[85,30],[70,120],[120,80],[138,110],[235,60]]]}),
      })
      assert.equal(signing.status,service ? 200 : 400)
      await page.getByLabel('Actions for ticket '+saved.id,{exact:true}).first().click()
      await page.getByText('View Tickets',{exact:true}).filter({visible:true}).first().click()
      const entry = page.locator('.history-list details').filter({hasText:saved.id})
      await entry.waitFor()
      if (!await entry.evaluate(e => e.open)) await entry.locator('summary').click()
      const view = entry.locator('.oc-view')
      await view.waitFor()
      const title = type.includes('AMC') ? 'AMC Service' : type === 'Warranty' ? 'Warranty Service' : type
      assert.equal(await entry.locator('summary strong').innerText(),title)
      assert.equal(await view.locator('.oc-problem b').innerText(),service ? 'Problem Reported By Customer' : 'Customer Requirement')
      assert.equal(await view.locator('.oc-problem strong').textContent(),updatedIssue)
      assert.equal(await view.locator('.oc-engineer').count(),service ? 1 : 0)
      if (service) await view.getByText('Remove seal',{exact:true}).waitFor()
      const exported = page.waitForEvent('download',{timeout:15000})
      await view.getByRole('button',{name:'Export PDF',exact:true}).click()
      const pdf = await exported
      const file = readFileSync(await pdf.path())
      capturePdf('ticket-engineer-' + type, file)
      const bytes = file.toString('latin1')
      assert.ok(bytes.startsWith('%PDF-'))
      if (type === 'Warranty') {
        const signed = await (await fetch(url+'?view=history')).json()
        assert.equal(signed.engineerSignature.warrantyVersion, warrantyVersion)
        await checkWarrantyPdf(file)
      } else if (type.includes('AMC')) {
        const body = await checkAmcPdf(file)
        assert.ok(body.includes('AMC-1'))
        assert.match(body, /AMC Coverage/)
        assert.match(body, type === 'New AMC' ? /Proposed AMC/ : type === 'AMC Renewal' ? /Proposed renewal/ : /Verify AMC coverage/)
      } else {
        assert.equal(bytes.match(/\/Type\s*\/Page\b/g)?.length,service ? 2 : 1)
      }
      if (type === 'Warranty' || type === 'Sales' || type === 'New AMC') {
        const opening = page.waitForEvent('popup')
        await view.getByRole('button',{name:'Preview PDF',exact:true}).click()
        const viewer = await opening
        await viewer.waitForURL('blob:**',{waitUntil:'commit',timeout:15000})
        await viewer.close()
      }
      if (type === 'Existing AMC') {
        // A pre-upgrade engineer signature has no AMC version or coverage snapshot.
        await admin.execute(
          "UPDATE ticket_engineer_signatures SET signature=JSON_REMOVE(signature,'$.amc') WHERE ticketId=?",
          [saved.id],
        )
        const before = await (await fetch(url + '?view=history')).json()
        assert.ok(before.engineerSignature.strokes.length)
        const old = page.waitForEvent('download', { timeout: 15000 })
        await view.getByRole('button', { name: 'Export PDF', exact: true }).click()
        const original = readFileSync(await (await old).path()).toString('latin1')
        assert.equal(original.match(/\/Type\s*\/Page\b/g)?.length, 2)
        assert.deepEqual((await (await fetch(url + '?view=history')).json()).engineerSignature,
          before.engineerSignature)
        console.log('PASS historical AMC engineer signature and original ticket terms')
      }
      await checkDocuments(view, type)
      assert.equal(await view.locator('.oc-charges').count(),0)
      if (type === 'Warranty') {
        assert.match(await view.innerText(),/10 Dec 2026/)
        assert.match(await view.innerText(),/ABC123/)
      } else if (service) {
        assert.match(await view.innerText(),/31 Mar 2027/)
        assert.equal(await view.locator('.oc-amc strong').first().innerText(),type)
      } else assert.equal(await view.locator('.oc-serials').count(),0)
      for (const [width,height] of [[320,568],[568,320],[768,1024],[960,780],[1440,900]]) {
        await page.setViewportSize({width,height})
        assert.ok(await view.evaluate(e => [e,...e.querySelectorAll('*')].every(el =>
          el.scrollWidth <= el.clientWidth + 1 || !el.clientWidth)),type+' view overflow '+width)
      }
      await view.getByRole('button',{name:'Quotation',exact:true}).click()
      const editor = page.locator('.quotation-editor')
      assert.equal(await editor.locator('.quote-reference input').inputValue(),saved.id)
      assert.equal(await editor.locator('.quote-name input').inputValue(),read.name)
      await editor.getByLabel('Close',{exact:true}).click()
      await view.getByRole('button',{name:'Completed',exact:true}).click()
      await checkStatus(entry, 'Completed')
      await view.getByRole('button',{name:'Job Reopen'}).click()
      await checkStatus(entry, 'Pending')
      await page.getByLabel('Close history',{exact:true}).click()
      await page.locator('.view-tickets').waitFor({state:'hidden'})
      console.log('PASS',type,saved.id,'create, edit, view, complete and reopen')
    }
    const results = await Promise.all(Array.from({length:8},async()=>{
      const r = await fetch(origin+'/api/tickets',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({customer:'C1',name:'Sample One',requestType:'Warranty',products:[],issue:'Optional fields'})})
      assert.equal(r.status,201)
      return (await r.json()).id
    }))
    assert.equal(new Set(results).size,8)
    results.sort().forEach((number, index) => checkNumber(number, sequence + index + 1, 'SE'))
    console.log('PASS simultaneous inserts and empty warranty')
    await checkLegacyAmc(page, form, origin, admin)
    const legacy = await fetch(origin+'/api/tickets',{method:'POST',headers:{'Content-Type':'application/json'},
      body:JSON.stringify({id:'JOB-001',customer:'C1',name:'Sample One',requestType:'Product sales',
        products:[
          {product:'Laptop',brand:'Demo',model:'A7',quantity:2,serials:['SN01','SN02'],problem:'16 GB'},
          {product:'Monitor',quantity:1,serials:['MON01'],problem:'Dual band'},
        ]})})
    assert.equal(legacy.status,201)
    const previous = await (await fetch(origin + '/api/tickets/JOB-001')).json()
    await page.reload()
    await page.getByLabel('Actions for ticket JOB-001',{exact:true}).first().click()
    await page.getByText('Edit',{exact:true}).filter({visible:true}).first().click()
    await field('issue').fill(issue)
    await form.getByText('Save changes',{exact:true}).click()
    await form.waitFor({state:'hidden'})
    const record = await (await fetch(origin+'/api/tickets/JOB-001')).json()
    assert.equal(record.issue, issue)
    assert.deepEqual(record.products[0].serials,['SN01','SN02'])
    assert.equal(record.products[0].problem,'16 GB')
    assert.deepEqual(record.products, previous.products)
    await page.getByLabel('Actions for ticket JOB-001', { exact: true }).click()
    await page.getByRole('menuitem', { name: 'View Tickets' }).click()
    const legacyView = page.locator('.history-list details').filter({ hasText: 'JOB-001' })
    await legacyView.waitFor()
    if (!await legacyView.evaluate(el => el.open)) await legacyView.locator('summary').click()
    await legacyView.getByText('SN01, SN02', { exact: true }).waitFor()
    await legacyView.getByText('MON01', { exact: true }).waitFor()
    assert.equal(await legacyView.getByText('Product Specification', { exact: true }).count(), 2)
    await legacyView.getByRole('button', { name: 'Completed', exact: true }).click()
    await checkStatus(legacyView, 'Completed')
    await page.getByLabel('Close history', { exact: true }).click()
    await page.locator('.view-tickets').waitFor({ state: 'hidden' })
    console.log('PASS legacy sale edit preserves product details')
    await page.goto(origin + '/#new-ticket')
    await field('requestType').selectOption('Service')
    await field('serviceType').selectOption('Service request')
    await form.getByLabel('Search customers').fill('Sample One')
    await form.getByLabel('Select customer Sample One').click()
    assert.equal(await field('mobile').inputValue(), '9999999999')
    const products = form.locator('.product-line')
    assert.deepEqual(await products.first().locator('label').allTextContents().then(labels => labels.map(l => l.trim())),
      ['Brand Name', 'Product', 'Model Number', 'Product Specification', 'Quantity'])
    await products.first().getByLabel('Brand Name').fill('Dell')
    await products.first().getByLabel('Product', { exact: true }).fill('Laptop')
    await products.first().getByLabel('Model Number').fill('5440')
    await products.first().getByLabel('Product Specification').fill('16 GB RAM')
    await products.first().getByLabel('Quantity').fill('2')
    await form.getByText('Add Product', { exact: true }).click()
    await products.last().getByLabel('Product', { exact: true }).fill('Monitor')
    await form.getByLabel('Problem Reported By Customer').fill('No display')
    await field('approximateServiceCharge').fill('500')
    await field('advanceAmount').fill('100')
    const submit = form.getByRole('button', {name:'Create ticket'})
    assert.ok(await submit.isEnabled())
    await form.getByText('Sign on Device').click()
    await form.getByText(/Customer agreed/).waitFor()
    const saving = page.waitForResponse(r => r.url().endsWith('/api/tickets') && r.request().method()==='POST')
    await submit.click()
    const saved = await saving
    assert.equal(saved.status(),201)
    const { id } = await saved.json()
    checkNumber(id, sequence + results.length + 1, 'SE')
    const detail = await (await fetch(origin+'/api/tickets/'+encodeURIComponent(id))).json()
    assert.equal(detail.status, 'Pending')
    assert.equal(detail.issue,'No display')
    assert.equal(detail.products[0].problem,'16 GB RAM')
    assert.equal(detail.products[0].quantity,2)
    assert.equal(detail.products[1].product,'Monitor')
    assert.equal(Number(detail.approximateServiceCharge),500)
    assert.equal(Number(detail.advanceAmount),100)
    console.log('PASS On-Call selection, multiple products, charges and simulated approval')
    const signature = async () => (await admin.execute(
      'SELECT * FROM ticket_signatures WHERE ticketId = ?', [id],
    ))[0]
    const original = await signature()
    assert.equal(original.length, 1)
    await form.waitFor({ state: 'hidden' })
    await page.getByLabel('Actions for ticket '+id,{exact:true}).first().click()
    await page.getByText('Edit',{exact:true}).filter({visible:true}).first().click()
    await form.waitFor()
    assert.equal(await form.getAttribute('data-compact-ticket'), 'edit')
    assert.equal(await field('id').inputValue(), id)
    assert.equal(await form.locator('.ticket-agreement').count(), 0)
    assert.equal(await form.getByLabel('Serial Number').count(), 0)
    assert.equal(await products.first().getByLabel('Brand Name').inputValue(), 'Dell')
    assert.equal(await products.first().getByLabel('Product Specification').inputValue(), '16 GB RAM')
    assert.equal(await form.getByLabel('Problem Reported By Customer').inputValue(), 'No display')
    await form.getByText('Add Product',{exact:true}).click()
    assert.equal(await products.count(),3)
    await products.last().getByText('Remove Product').click()
    for (const [width,height] of [[320,568],[568,320],[621,740],[768,1024],[1024,768],[1080,768],[1440,900]]) {
      await page.setViewportSize({width,height})
      assert.equal(await form.locator('.choice-field:visible, .mobile-choice:visible').count(),1)
      assert.ok(await form.locator('.ticket-fields').evaluate(e => e.scrollWidth <= e.clientWidth + 1),'edit overflow '+width)
    }
    await products.first().getByLabel('Product Specification').fill('32 GB RAM')
    await field('issue').fill('No display on startup')
    await form.getByText('Save changes',{exact:true}).click()
    await form.waitFor({state:'hidden'})
    const updated = await (await fetch(origin+'/api/tickets/'+encodeURIComponent(id))).json()
    assert.equal(updated.products[0].problem, '32 GB RAM')
    assert.equal(updated.issue, 'No display on startup')
    assert.deepEqual(updated.products[1],detail.products[1])
    for (const key of ['customer','name','mobile','id','approximateServiceCharge','advanceAmount','priority','department'])
      assert.equal(updated[key],detail[key],key)
    assert.deepEqual(await signature(),original)
    console.log('PASS On-Call edit layout, fields, saved changes and original acknowledgement')
    await page.getByLabel('Actions for ticket '+id,{exact:true}).first().click()
    await page.getByText('View Tickets',{exact:true}).filter({visible:true}).first().click()
    const entry = page.locator('.history-list details').filter({ hasText: id })
    await entry.waitFor()
    if (!await entry.evaluate(e => e.open)) await entry.locator('summary').click()
    const view = entry.locator('.oc-view')
    await view.waitFor()
    assert.equal(await view.locator('.oc-product').count(), 2)
    await checkDocuments(view, 'On-Call Service')
    assert.match(await view.innerText(), /32 GB RAM/)
    assert.doesNotMatch(await view.innerText(), /Serial number/i)
    const button = name => view.getByRole('button',{name, exact:true})
    assert.match(await view.locator('.oc-approval').innerText(), /Not approved/)
    await button('View signature').click()
    await view.locator('.signature-preview svg').waitFor()
    assert.match(await view.locator('.signature-preview').innerText(), /Original ticket acknowledgement/)
    await button('Hide signature').click()
    const ticketUrl = origin+'/api/tickets/'+encodeURIComponent(id)
    const readInk = async () => (await (await fetch(ticketUrl+'?view=history')).json()).engineerSignature
    assert.equal(await readInk(),null)
    await button('Sign on Device').click()
    const pad = page.locator('.device-review .engineer-pad')
    await pad.getByLabel('Engineer name').fill('Test Engineer')
    const seal = pad.getByRole('checkbox')
    assert.ok(!await seal.isChecked())
    await seal.check()
    const canvas = pad.locator('canvas')
    await canvas.scrollIntoViewIfNeeded()
    const box = await canvas.boundingBox()
    await page.mouse.move(box.x+30,box.y+70)
    await page.mouse.down()
    for (const [x,y] of [[100,20],[90,80],[150,50],[200,70],[250,45]]) {
      await page.mouse.move(box.x+x,box.y+y,{steps:5})
    }
    await page.mouse.up()
    await pad.getByText('Confirm signature and seal').click()
    await button('Remove seal').waitFor()
    const engineer = await readInk()
    assert.equal(engineer.sealed,true)
    assert.equal(engineer.name,'Test Engineer')
    await page.reload()
    await page.getByLabel('Actions for ticket '+id,{exact:true}).first().click()
    await page.getByText('View Tickets',{exact:true}).filter({visible:true}).first().click()
    await entry.waitFor()
    if (!await entry.evaluate(e => e.open)) await entry.locator('summary').click()
    await button('Remove seal').waitFor()
    const popup = page.waitForEvent('popup')
    await button('Preview PDF').click()
    const preview = await popup
    await preview.waitForURL('blob:**',{waitUntil:'commit',timeout:15000})
    await preview.close()
    const download = page.waitForEvent('download',{timeout:15000})
    await button('Export PDF').click()
    const file = await download
    assert.match(file.suggestedFilename(),/^Ticket-.*SE\.pdf$/)
    capturePdf('ticket-engineer-On-Call', readFileSync(await file.path()))
    await button('Remove seal').click()
    await button('Add company seal').waitFor()
    assert.equal((await readInk()).sealed,false)
    assert.equal((await readInk()).signedAt,engineer.signedAt)
    await button('Add company seal').click()
    await button('Remove seal').waitFor()
    const stale = await fetch(ticketUrl+'/engineer-signature',{
      method:'PUT',headers:{'Content-Type':'application/json','X-Record-Version':updated.editVersion},
      body:JSON.stringify({action:'clear',revision:engineer.revision}),
    })
    assert.equal(stale.status,409)
    console.log('PASS ticket engineer signature, seal, PDF and stale revision protection')
    for (const [width,height] of [[320,568],[568,320],[768,1024],[960,780],[1440,900]]) {
      await page.setViewportSize({width,height})
      assert.ok(await view.evaluate(e => [e,...e.querySelectorAll('*')].every(el =>
        el.scrollWidth <= el.clientWidth + 1 || !el.clientWidth)), 'view overflow '+width)
    }
    await button('Quotation').click()
    const quote = page.locator('.quotation-editor')
    await quote.waitFor()
    assert.equal(await quote.locator('.quote-reference input').inputValue(),id)
    assert.equal(await quote.locator('.quote-name input').inputValue(),updated.name)
    await quote.getByLabel('Product name', { exact: true }).fill('Service')
    await quote.getByLabel(/Unit price/).fill('500')
    const quoteSave = page.waitForResponse(r => r.url().endsWith('/api/quotations') && r.request().method() === 'POST')
    await quote.getByText('Save Quotation',{exact:true}).click()
    assert.ok((await quoteSave).ok())
    await quote.waitFor({state:'hidden'})
    await button('Completed').click()
    await checkStatus(entry, 'Completed')
    await button('Job Reopen').click()
    await checkStatus(entry, 'Pending')
    assert.ok(await button('Job Reopen').isDisabled())
    assert.deepEqual((await readInk()).strokes,engineer.strokes)
    await button('Clear signature').click()
    await button('Sign on Device').waitFor()
    assert.equal(await readInk(),null)
    assert.deepEqual(await signature(),original)
    console.log('PASS On-Call history layout, quotation save, signature, completion and reopen')
    await page.getByLabel('Close history', { exact: true }).click()
    const tickets = page.locator('.ticket-register .results')
    const completed = tickets.locator('article').filter({ has: page.getByLabel('Actions for ticket JOB-001', { exact: true }) })
    const row = tickets.locator('article').filter({ has: page.getByLabel('Actions for ticket ' + id, { exact: true }) })
    for (const layout of ['Grid view', 'List view']) {
      await tickets.getByLabel(layout, { exact: true }).click()
      // The saved issue and specification changed after the original acknowledgement.
      assert.equal(await row.locator('.row-approval-value').innerText(), 'Not approved')
      assert.equal(await completed.locator('.row-approval-value').innerText(), 'Not approved')
      for (const width of [320, 360, 768, 1180, 1280, 1440]) {
        await page.setViewportSize({ width, height: 800 })
        await checkBadge(row.locator('.ticket-state'), 'Pending')
        await checkBadge(completed.locator('.ticket-state'), 'Completed')
        assert.ok(await row.evaluate(el => {
          const cells = [...el.querySelectorAll('.ticket-state,.ticket-priority,.row-approval,time,button[aria-haspopup]')]
          const rects = cells.map(cell => cell.getBoundingClientRect())
          return cells.length === 5 && cells.every(cell => cell.scrollWidth <= cell.clientWidth + 1) &&
            rects.every((a, i) => a.left >= 0 && a.right <= innerWidth + 1 &&
              rects.slice(i + 1).every(b => a.right <= b.left || a.left >= b.right || a.bottom <= b.top || a.top >= b.bottom))
        }), layout + ' overlap at ' + width)
        const trigger = row.getByRole('button', { name: 'Actions for ticket ' + id, exact: true })
        await trigger.click()
        const menu = row.getByRole('menu')
        await menu.waitFor()
        for (const block of ['center', 'end']) {
          await trigger.evaluate((el, block) => el.scrollIntoView({ block }), block)
          assert.ok(await menu.evaluate(async el => {
            await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))
            const box = el.getBoundingClientRect()
            return box.left >= 0 && box.top >= 0 && box.bottom <= innerHeight + 1 &&
              box.right <= innerWidth + 1 && el.scrollWidth <= el.clientWidth + 1
          }), layout + ' menu clipped at ' + width + ' ' + block)
        }
        await page.keyboard.press('Escape')
        await menu.waitFor({ state: 'hidden' })
      }
    }
    assert.deepEqual(errors, [])
    console.log('PASS desktop and mobile ticket list/grid status, priority, actions and layout')
    await page.goto(origin + '/#dashboard')
    const recent = page.locator('.dash-recent')
    const metrics = page.locator('.dash-counts .metric')
    const completedMetric = metrics.filter({ hasText: 'Completed tickets' })
    await completedMetric.waitFor()
    assert.equal(await metrics.filter({ hasText: 'New tickets' }).count(), 0)
    await checkNumberColumn(recent, recent.locator('[data-state="Pending"]').first())
    await completedMetric.click()
    await completed.waitFor()
    assert.equal(await tickets.locator('.ticket-state[data-status="Pending"]').count(), 0)
    await page.goto(origin + '/#dashboard')
    await metrics.filter({ hasText: 'Pending tickets' }).click()
    await row.waitFor()
    assert.equal(await tickets.locator('.ticket-state[data-status="Completed"]').count(), 0)
    await page.goto(origin + '/#customer-register')
    await page.getByLabel('Search customer history').fill('9999999999')
    await page.locator('.customer-summary').getByText('Sample One', { exact: true }).click()
    const activity = page.locator('.customer-activity')
    await checkNumberColumn(activity, activity.locator('[data-status="Pending"]').first())
    console.log('PASS dashboard and customer history ticket numbers and Pending badges')
    await page.goto(origin + '/#new-ticket')
    await field('requestType').selectOption('Service')
    await field('serviceType').selectOption('Service request')
    await form.getByLabel('Search customers').fill('Sample One')
    await form.getByLabel('Select customer Sample One').click()
    await form.getByLabel('Problem Reported By Customer').fill('Unsigned service request')
    await form.getByText(/signature is optional/).waitFor()
    const unsignedSave = page.waitForResponse(r => r.url().endsWith('/api/tickets') && r.request().method() === 'POST')
    await submit.click()
    const unsigned = await unsignedSave
    assert.equal(unsigned.status(), 201)
    assert.ok(!('agreement' in unsigned.request().postDataJSON()))
    const created = await unsigned.json()
    assert.equal(created.status, 'Pending')
    const [signatures] = await admin.execute('SELECT ticketId FROM ticket_signatures WHERE ticketId = ?', [created.id])
    assert.equal(signatures.length, 0)
    // Read the actual saved ticket, not the form's temporary state. No
    // approval request or signature from the earlier signed case may leak in.
    const read = await page.request.get(origin + '/api/tickets/' + encodeURIComponent(created.id) + '?view=history')
    assert.equal(read.status(), 200)
    const persisted = await read.json()
    assert.equal(persisted.id, created.id)
    assert.equal(persisted.status, 'Pending')
    assert.equal(persisted.issue, 'Unsigned service request')
    assert.ok(!persisted.creationSignature && !persisted.originalAcknowledgement)
    assert.ok(!persisted.ticketApproval?.signedAt && !persisted.ticketApproval?.pending)
    await page.goto(origin + '/#tickets')
    await page.reload()
    await page.getByRole('searchbox', { name: 'Search ticket history' }).fill(created.id)
    const action = page.getByRole('button', { name: 'Actions for ticket ' + created.id, exact: true })
    const reopened = page.locator('.ticket-rows article').filter({ has: action })
    await reopened.waitFor()
    assert.equal(await reopened.locator('.ticket-state').innerText(), 'Pending')
    assert.equal(await reopened.locator('.row-approval-value').innerText(), 'Not approved')
    await action.click()
    await reopened.getByRole('menuitem', { name: 'View Tickets', exact: true }).click()
    await page.locator('.oc-approval').getByText(/Not approved/).first().waitFor()
    assert.deepEqual(await signature(), original)
    assert.deepEqual(errors, [])
    console.log('PASS unsigned On-Call ticket stays pending and unapproved after reload, original signature unchanged')
  } finally { await browser.close() }
})
