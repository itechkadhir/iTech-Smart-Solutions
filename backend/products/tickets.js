import { linkSubmission, reserveSubmission } from './submissions.js'
import { catalogDepartment } from './ticketDepartment.js'
import { isDeepStrictEqual } from 'node:util'
import { onCallRequest, ticketSuffix } from '../../shared/recordOptions.mjs'
import { creationHash, reviewOf, signatureCustomer } from '../signing/approvalReview.js'
import { nextTicketPrefix } from '../ticketRequests.js'
import { currentAmc } from '../amcCoverage.js'
import {
  lockCustomers, releaseCustomers, registerTicketCustomer, ticketProfile,
} from '../customerLookup.js'

const positive = (n) => Number.isInteger(n) && n > 0 && n <= 4294967295

async function productRows(db, ids) {
  const [rows] = await db.execute(
    `
    SELECT l.ticketId, l.id, l.lineNo, l.productId, l.product, l.brand, l.model,
           l.quantity, l.problem, s.serialNumber
    FROM ticket_products l
    LEFT JOIN ticket_product_serials s ON s.ticketProductId = l.id
    WHERE l.ticketId IN (${ids.map(() => '?').join(',')}) ORDER BY l.ticketId, l.lineNo, s.unitNo
  `,
    ids,
  )
  return rows
}

export async function ticketProducts(db, ticket) {
  return productLines(ticket, await productRows(db, [ticket.id]))
}

export async function ticketProductBatch(db, tickets) {
  if (!tickets.length) return new Map()
  const rows = await productRows(db, tickets.map(ticket => ticket.id))
  const groups = Map.groupBy(rows, row => row.ticketId)
  return new Map(tickets.map(ticket => [ticket.id, productLines(ticket, groups.get(ticket.id) ?? [])]))
}

function productLines(ticket, rows) {
  // A pre-migration client may still create a flat ticket after the initial backfill.
  if (!rows.length && (ticket.product || ticket.brand || ticket.model)) {
    return [
      {
        id: 0,
        lineNo: 1,
        productId: null,
        product: ticket.product,
        brand: ticket.brand,
        model: ticket.model,
        quantity: 1,
        problem: '',
        serials: [],
      },
    ]
  }
  const lines = new Map()
  for (const { ticketId, serialNumber, ...row } of rows) {
    if (!lines.has(row.id)) lines.set(row.id, { ...row, serials: [] })
    if (serialNumber !== null) lines.get(row.id).serials.push(serialNumber)
  }
  return [...lines.values()]
}

// Older clients send only the three flat fields. Preserve the other lines and unit details.
async function legacyInput(db, data, saved, values, check) {
  const [first, ...rest] = saved
  const product = data.product === undefined && first ? first.product : values.product
  const brand = data.brand === undefined && first ? first.brand : values.brand
  const model = data.model === undefined && first ? first.model : values.model
  if (!product && !brand && !model && !first) return []
  if (first && product === first.product) return [{ ...first, brand, model }, ...rest]
  check(
    !first || (!rest.length && !first.serials.length && !first.problem && first.quantity === 1),
    'Reopen the ticket to edit its products.',
  )
  if (!product && !brand && !model) return []
  const [matches] = await db.execute(
    'SELECT id AS productId FROM products WHERE name = ? AND deletedAt IS NULL',
    [product],
  )
  check(matches.length <= 1, 'More than one product has this name. Choose a product from the list.')
  return [
    {
      ...matches[0],
      product,
      brand,
      model,
      quantity: 1,
      legacy: !matches.length,
    },
  ]
}

async function resolveLines(db, input, saved, { legacy, allowManual, warranty, department }, { check, read }) {
  const byId = new Map(saved.map((row) => [row.id, row]))
  const ids = new Set()
  const lines = input.map((line) => {
    check(line && typeof line === 'object' && !Array.isArray(line), 'Invalid product entry.')
    const original = byId.get(line.id)
    check(line.id == null || original, 'Reopen this ticket to update its products.')
    byId.delete(line.id)
    check(positive(line.quantity), 'Quantity must be a positive whole number.')
    const serials = line.serials ?? []
    check(
      Array.isArray(serials) && serials.length <= line.quantity,
      'Enter at most one serial number per unit.',
    )
    const details = {
      brand: read(line, 'brand'),
      model: read(line, 'model'),
      quantity: line.quantity,
      problem: read(line, 'problem', 4000),
      serials: serials.map((value) => {
        check(
          typeof value === 'string' &&
            value.trim() &&
            value.trim().length <= 255 &&
            !/[\r\n]/.test(value),
          'Enter a valid serial number for each identified unit.',
        )
        return value.trim()
      }),
    }
    if (allowManual && line.productId == null && line.product !== undefined) {
      const product = read(line, 'product')
      check(product || warranty, 'Enter a product name.')
      if (original?.product === product) return { ...original, ...details }
      return {
        ...details,
        id: original?.id,
        lineNo: original?.lineNo,
        product,
        productId: null,
      }
    }
    if (original && original.productId === line.productId) {
      return { ...original, ...details }
    }
    if (legacy && line.legacy) {
      return {
        ...details,
        product: line.product,
        productId: null,
      }
    }
    check(
      positive(line.productId),
      'Select a product name from the catalog.',
    )
    ids.add(line.productId)
    return {
      ...details,
      id: original?.id,
      lineNo: original?.lineNo,
      productId: line.productId,
    }
  })
  if (!ids.size) return lines
  const [available] = await db.query(
    `
    SELECT id, name, department FROM products
    WHERE id IN (?) AND active = 1 AND deletedAt IS NULL
    LOCK IN SHARE MODE
  `,
    [[...ids]],
  )
  const catalog = new Map(available.map((row) => [row.id, row]))
  for (const line of lines) {
    if (line.product !== undefined) continue
    const item = catalog.get(line.productId)
    check(
      item,
      'This product is no longer available. Refresh the ticket and select an available product.',
    )
    check(!department || item.department.toLowerCase() === department.toLowerCase(),
      'Select a product from the ticket department.')
    line.product = item.name
  }
  return lines
}

async function writeLines(db, ticketId, lines, saved) {
  if (!lines.length && !saved.length) return
  const removed = new Set(saved.map((line) => line.id))
  for (const line of lines) removed.delete(line.id)
  if (removed.size) {
    await db.query('DELETE FROM ticket_products WHERE ticketId = ? AND id IN (?)', [
      ticketId,
      [...removed],
    ])
  }
  if (!lines.length) return
  // Retained lines keep their identity and creation date. New lines are appended.
  let last = saved.at(-1)?.lineNo ?? 0
  const rows = lines.map((line) => [
    ticketId,
    line.lineNo ?? ++last,
    line.productId,
    line.product,
    line.brand,
    line.model,
    line.quantity,
    line.problem,
  ])
  await db.query(
    `
    INSERT INTO ticket_products
      (ticketId, lineNo, productId, product, brand, model, quantity, problem)
    VALUES ? ON DUPLICATE KEY UPDATE
      productId = VALUES(productId), product = VALUES(product),
      brand = VALUES(brand), model = VALUES(model), quantity = VALUES(quantity), problem = VALUES(problem)
  `,
    [rows],
  )
  if (saved.some((line) => line.serials.length)) {
    await db.query('DELETE FROM ticket_product_serials WHERE ticketProductId IN (?)', [
      saved.map((row) => row.id),
    ])
  }
  if (!lines.some((line) => line.serials.length)) return
  const [records] = await db.execute('SELECT id, lineNo FROM ticket_products WHERE ticketId = ?', [
    ticketId,
  ])
  const ids = new Map(records.map((row) => [row.lineNo, row.id]))
  const serials = lines.flatMap((line, index) =>
    line.serials.map((serial, unit) => [ids.get(rows[index][1]), unit + 1, serial]),
  )
  await db.query(
    'INSERT INTO ticket_product_serials (ticketProductId, unitNo, serialNumber) VALUES ?',
    [serials],
  )
}

export async function resolveTicketProducts(connection, values, data, validation, saved = [], creating = true) {
  const { check } = validation
  const legacy = data.products === undefined
  const input = legacy ? await legacyInput(connection, data, saved, values, check) : data.products
  check(Array.isArray(input), 'Expected product entries.')
  // Keep accepting manual sales from older clients and existing tickets.
  const allowManual = !legacy && [onCallRequest, 'Product sales', 'Project', 'AMC', 'Warranty'].includes(values.requestType)
  return resolveLines(connection, input, saved, {
    department: creating && !legacy && values.requestType === onCallRequest && catalogDepartment(values.department),
    legacy, allowManual, warranty: values.requestType === 'Warranty',
  }, validation)
}

// Compare the actual persisted values while the ticket is locked. SQL defaults,
// decimal formatting and generated ticket numbers are resolved by this point.
async function saveApproval(connection, id, previousReview, signature) {
  const [[ticket]] = await connection.execute('SELECT * FROM tickets WHERE id = ?', [id])
  const review = reviewOf(ticket, await ticketProducts(connection, ticket))
  if (previousReview) {
    if (!previousReview.hash.equals(review.hash)) {
      // An undo must never restore an older approval or an outstanding signing link.
      await connection.execute('UPDATE tickets SET approvalRevision = approvalRevision + 1 WHERE id = ?', [id])
    }
    return
  }
  const { reviewed } = signature
  const acknowledgement = reviewed && {
    ...review.details,
    consent: reviewed.consent,
    signer: reviewed.signer,
    method: reviewed.method,
    // The creation review precedes assignment of the final ticket number.
    reviewedSummary: reviewed.summary,
  }
  await connection.execute(
    `INSERT INTO ticket_signatures
       (ticketId, strokes, signedAt, consentVersion, customerHash, summaryHash, contentHash, acknowledgement)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      id, JSON.stringify(signature.strokes), signature.signedAt,
      signature.consentVersion, signatureCustomer(ticket), signature.summaryHash,
      reviewed ? creationHash(review) : null, acknowledgement ? JSON.stringify(acknowledgement) : null,
    ],
  )
}

// Run only inside the ticket transaction. Signature previews must stay read-only.
async function linkManualProducts(connection, department, lines, check) {
  const manual = lines.filter(line => !line.productId)
  if (!manual.length) return
  const byName = Map.groupBy(manual, line => line.product)
  const names = [...byName.keys()].sort()
  const rows = names.map(name => {
    const brands = new Set(byName.get(name).map(line => line.brand).filter(Boolean))
    return [name, department, '', 0, brands.size === 1 ? [...brands][0] : '']
  })
  await connection.query(
    `INSERT INTO products (name, department, description, displayOrder, brand) VALUES ?
     ON DUPLICATE KEY UPDATE id = id`, [rows],
  )
  // Match using the catalog's collation, including case variants in the same ticket.
  const requested = names.map(() => 'SELECT ? AS inputName').join(' UNION ALL ')
  const [items] = await connection.query(
    `SELECT requested.inputName, p.id, p.active, p.deletedAt
     FROM (${requested}) requested
     JOIN products p ON p.name = requested.inputName AND p.department = ?
     FOR UPDATE`, [...names, department],
  )
  check(items.length === names.length, 'Could not match the new products. Please retry.', 409)
  for (const item of items) {
    check(item.active && !item.deletedAt, 'This product is inactive or archived. Review it in Master Data.', 409)
    for (const line of byName.get(item.inputName)) line.productId = item.id
  }
}

export async function saveTicket(db, values, data, previousId, validation) {
  const { check } = validation
  const profile = !previousId && !values.customer && ticketProfile(values, validation.directoryCustomer)
  const connection = await db.getConnection()
  try {
    if (profile) await lockCustomers(connection)
    await connection.beginTransaction()
    if (validation.submission) {
      const replay = await reserveSubmission(connection, validation.submission, data, check)
      if (replay) {
        await connection.commit()
        return replay
      }
    }
    if (!previousId && values.customer) {
      const [[selected]] = await connection.execute(
        'SELECT customer FROM customers WHERE customer = ? AND archivedAt IS NULL FOR UPDATE', [values.customer],
      )
      check(selected?.customer === values.customer, 'Customer changed or was deleted. Select the customer again.', 409)
    }
    let saved = []
    let previousReview, signature
    let previousAmc
    if (previousId) {
      const [[row]] = await connection.execute(
        'SELECT * FROM tickets WHERE id = ? AND archivedAt IS NULL FOR UPDATE',
        [previousId],
      )
      check(row, 'Ticket no longer exists. Refresh the page.', 404)
      saved = await ticketProducts(connection, row)
      if (values.customer && values.customer !== row.customer) {
        const [[archived]] = await connection.execute(
          'SELECT archivedAt FROM customers WHERE customer = ? FOR UPDATE', [values.customer],
        )
        check(!archived?.archivedAt, 'Customer archived. Select an active customer.', 409)
      }
      const current = await currentAmc(connection, row, true)
      validation.verifyEdit?.(current, saved)
      if (row.requestType === 'AMC') {
        const sameReference = values.requestType === 'AMC' && values.customer === row.customer &&
          (values.amcNumber === undefined || values.amcNumber === current.amcNumber || values.amcNumber === row.amcNumber)
        const sameType = !row.amcType || values.amcType === undefined || values.amcType === row.amcType
        check(
          !current.amcOwned || (sameReference && sameType),
          'This ticket owns a saved AMC. Keep its customer, service type and contract reference.',
          409,
        )
        if (current.amcLinked && sameReference) {
          // The form displays the live expiry. An unrelated edit must never copy
          // that date over the original ticket used for a signed document.
          values.amcNumber = row.amcNumber
          values.amcExpiry = row.amcExpiry
        }
        previousAmc = row
      }
      previousReview = reviewOf(row, saved)
    }
    if (!previousId && validation.beforeCreate) await validation.beforeCreate(connection, values, data)
    const lines = await resolveTicketProducts(connection, values, data, validation, saved, !previousId)
    const retained = lines.filter((line) => line.id)
    check(
      retained.every((line, i) => !i || retained[i - 1].lineNo < line.lineNo) &&
        retained.every((line, i) => lines[i] === line),
      'Append new products after existing entries.',
    )
    // Keep the first line compatible with existing reports and older consumers.
    for (const field of ['product', 'brand', 'model']) values[field] = lines[0]?.[field] ?? ''
    if (previousId) {
      await connection.query('UPDATE tickets SET ? WHERE id = ?', [values, previousId])
    } else {
      if (profile) values.customer = await registerTicketCustomer(connection, profile, check)
      signature = validation.authorizeCreation(lines)
      const department = catalogDepartment(values.department)
      if (department && values.requestType === onCallRequest && data.products !== undefined) {
        await linkManualProducts(connection, department, lines, check)
      }
      if (!values.id) values.id = await nextTicketPrefix(connection, true) + ticketSuffix(values.requestType)
      await connection.query('INSERT INTO tickets SET ?', [values])
      await connection.execute('INSERT INTO ticket_identities (ticketId) VALUES (?)', [values.id])
      if (validation.submission) await linkSubmission(connection, validation.submission, values.id)
      const [[created]] = await connection.execute(
        'SELECT createdAt FROM tickets WHERE id = ?', [values.id],
      )
      values.createdAt = created.createdAt
    }
    if (saved[0]?.id === 0 || !isDeepStrictEqual(lines, saved)) {
      await writeLines(connection, values.id, lines, saved)
    }
    if (!previousId) await validation.afterCreate?.(connection, values)
    if (previousReview || signature) await saveApproval(connection, values.id, previousReview, signature)
    if (values.requestType === 'AMC') {
      const current = await currentAmc(connection, {
        amcType: previousAmc?.amcType, amcNumber: previousAmc?.amcNumber, amcExpiry: previousAmc?.amcExpiry,
        ...values,
      }, true)
      Object.assign(values, current)
    }
    await connection.commit()
  } catch (error) {
    await connection.rollback()
    throw error
  } finally {
    if (profile) await releaseCustomers(connection)
    else connection.release()
  }
}
