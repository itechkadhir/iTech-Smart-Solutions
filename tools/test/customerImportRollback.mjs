import assert from 'node:assert/strict'
import { utils, write } from '../../frontend/node_modules/xlsx/xlsx.mjs'
import { matchColumns, openWorkbook, prepareCustomers } from '../../frontend/src/customerWorkbook.js'
import { newQuotation } from '../../frontend/src/quotation.js'
import { stage } from './stage.mjs'

async function readBatch() {
  const book = utils.book_new()
  const data = Array.from({ length: 5000 }, (_, i) => [
    String(i + 1).padStart(5, '0'), 'Sample ' + i, i % 2 ? ' individual ' : 'COMPANY',
  ])
  const sheet = utils.aoa_to_sheet([['Directory'], [], ['Customer ID', 'Name', 'Customer type'], ...data])
  utils.book_append_sheet(book, sheet, 'Customers')
  const file = new File([write(book, { type: 'array', bookType: 'xlsx' })], 'batch.xlsx')
  const { rows, header } = (await openWorkbook(file)).sheet('Customers')
  const { customers, rowNumbers, errors } = prepareCustomers(rows, header, matchColumns(rows[header]))
  assert.deepEqual(errors, [])
  assert.equal(customers.length, 5000)
  assert.equal(rowNumbers.at(-1), 5003)
  assert.equal(customers.at(-1).customer, '05000')
  return { customers, rowNumbers }
}

await stage(async ({ admin, host, hostPool, serve }) => {
  assert.equal((await admin.query('SELECT DATABASE() db'))[0][0].db, 'synthetic')
  const { origin } = await serve(() => host.before(hostPool, {}))
  async function post(path, body, status) {
    const response = await fetch(origin + '/api/' + path, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
    })
    const result = await response.json()
    assert.equal(response.status, status, path + ' ' + (result.error ?? ''))
    return result
  }
  const upload = (body, status = 200) => post('customers/import', body, status)
  const original = { customer: '00000', name: 'Original' }
  await upload({ customers: [original] })
  const ticketId = 'ROLLBACK-1'
  await post('tickets', { ...original, id: ticketId, requestType: 'Product sales',
    date: '2026-12-01T10:00:00.000Z', issue: 'Printer' }, 201)
  const quote = { ...newQuotation(), name: original.name, ticketId, ticketCustomer: original.customer,
    signer: 'Sample', signature: { sealed: true, strokes: [[[10, 10], [60, 30]]] } }
  Object.assign(quote.items[0], { name: 'Printer', price: '100.03' })
  await post('quotations', { quote, revision: 0 }, 201)
  const snapshot = async () => (await admin.query(`
    SELECT c.*, t.id AS ticket, t.historyKey, l.ticketKey, l.issuedId, q.revision, q.details
    FROM customers c JOIN tickets t ON t.customer=c.customer
    JOIN ticket_identities i ON i.ticketId=t.id
    JOIN quotation_ticket_links l ON l.ticketKey=i.ticketKey AND l.customer=c.customer
    JOIN quotation_records q ON q.id=l.quoteId WHERE c.customer='00000'`))[0]
  const before = await snapshot()
  assert.equal(before.length, 1)
  async function verify(count) {
    assert.equal((await admin.query('SELECT COUNT(*) n FROM customers'))[0][0].n, count)
    assert.deepEqual(await snapshot(), before)
  }

  const batch = await readBatch()
  for (const [invalid, status] of [[{ type: 'Other' }, 400], [{ customer: original.customer }, 409]]) {
    const changed = batch.customers.with(-1, { ...batch.customers.at(-1), ...invalid })
    const result = await upload({ ...batch, customers: changed }, status)
    assert.match(result.error, /row 5003\b/i)
    await verify(1)
  }

  // A session variable survives rollback. The single-connection pool lets
  // us prove the real database reached the very last row before failing.
  await admin.query(`CREATE TRIGGER fail_last BEFORE INSERT ON customers FOR EACH ROW
    BEGIN
      SET @attempts = COALESCE(@attempts, 0) + 1;
      IF NEW.customer = '05000' THEN
        SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Synthetic final row failure';
      END IF;
    END`)
  await upload(batch, 503)
  assert.equal(Number((await hostPool.query('SELECT @attempts n'))[0][0].n), 5000)
  await verify(1)
  await admin.query('DROP TRIGGER fail_last')
  console.log('PASS final Excel row validation, ID conflict and full rollback after 5,000 attempted inserts')

  assert.deepEqual(await upload(batch), { imported: 5000, skipped: 0 })
  assert.deepEqual(await upload(batch), { imported: 0, skipped: 5000 })
  await verify(5001)
  const [saved] = await admin.query("SELECT customer, name, type FROM customers WHERE customer <> '00000' ORDER BY serial")
  assert.deepEqual(saved, batch.customers.map(({ customer, name, type }) => ({ customer, name, type })))
  console.log('PASS XLSX retry and replay preserve all types, IDs, order, original ticket link and signed quotation')
}, { connectionLimit: 1 })
