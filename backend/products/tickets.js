import { randomBytes } from 'node:crypto'
import { customerVersion } from '../recordVersions.js'
import {
  lockCustomers,
  protectAmbiguousHistory,
  registerTicketCustomer,
  releaseCustomers,
  ticketProfile,
} from '../customerLookup.js'
import { isDeepStrictEqual } from 'node:util'

const positive = (n) => Number.isInteger(n) && n > 0 && n <= 4294967295

export async function ticketProducts(db, ticket) {
  const [rows] = await db.execute(
    `
    SELECT l.id, l.lineNo, l.productId, l.categoryId, l.categoryName, l.product, l.brand, l.model,
           l.quantity, l.problem, s.serialNumber
    FROM ticket_products l
    LEFT JOIN ticket_product_serials s ON s.ticketProductId = l.id
    WHERE l.ticketId = ? ORDER BY l.lineNo, s.unitNo
  `,
    [ticket.id],
  )
  // A pre-migration client may still create a flat ticket after the initial backfill.
  if (!rows.length && (ticket.product || ticket.brand || ticket.model)) {
    return [
      {
        id: 0,
        lineNo: 1,
        productId: null,
        categoryId: null,
        categoryName: '',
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
  for (const { serialNumber, ...row } of rows) {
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
    'SELECT id AS productId, categoryId FROM product_types WHERE name = ? AND deletedAt IS NULL',
    [product],
  )
  check(matches.length <= 1, 'More than one product matches this name. Select the product again in the ticket form.')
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

async function resolveLines(db, input, saved, { legacy, allowManual, requestType }, { check, read }) {
  const specificationError = requestType === 'Product sales'
    ? 'Invalid product specification (maximum 4000 characters).'
    : undefined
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
      problem: read(line, 'problem', 4000, specificationError),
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
    if (allowManual && line.productId == null && line.categoryId == null && line.product !== undefined) {
      const product = read(line, 'product')
      check(product, 'Enter a product name.')
      if (original?.product === product) return { ...original, ...details }
      return {
        ...details,
        id: original?.id,
        lineNo: original?.lineNo,
        product,
        productId: null,
        categoryId: null,
        categoryName: '',
      }
    }
    if (
      original &&
      original.productId === line.productId &&
      original.categoryId === line.categoryId
    ) {
      return { ...original, ...details }
    }
    if (legacy && line.legacy) {
      return {
        ...details,
        product: line.product,
        productId: null,
        categoryId: null,
        categoryName: '',
      }
    }
    check(
      positive(line.productId) && positive(line.categoryId),
      'Select a product name from the catalog.',
    )
    ids.add(line.productId)
    return {
      ...details,
      id: original?.id,
      lineNo: original?.lineNo,
      productId: line.productId,
      categoryId: line.categoryId,
    }
  })
  if (!ids.size) return lines
  const [available] = await db.query(
    `
    SELECT p.id, p.name, p.categoryId, c.name AS categoryName
    FROM product_types p JOIN product_categories c ON c.id = p.categoryId
    WHERE p.id IN (?) AND p.active = 1 AND c.active = 1
      AND p.deletedAt IS NULL AND c.deletedAt IS NULL
    LOCK IN SHARE MODE
  `,
    [[...ids]],
  )
  const catalog = new Map(available.map((row) => [row.id, row]))
  for (const line of lines) {
    if (line.product !== undefined) continue
    const item = catalog.get(line.productId)
    check(
      item && item.categoryId === line.categoryId,
      'Select an active product from the list.',
    )
    line.product = item.name
    line.categoryName = item.categoryName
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
    line.categoryId,
    line.categoryName,
    line.product,
    line.brand,
    line.model,
    line.quantity,
    line.problem,
  ])
  await db.query(
    `
    INSERT INTO ticket_products
      (ticketId, lineNo, productId, categoryId, categoryName, product, brand, model, quantity, problem)
    VALUES ? ON DUPLICATE KEY UPDATE
      productId = VALUES(productId), categoryId = VALUES(categoryId),
      categoryName = VALUES(categoryName), product = VALUES(product),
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

export async function resolveTicketProducts(connection, values, data, validation, saved = [], previous) {
  const { check } = validation
  const legacy = data.products === undefined
  const input = legacy ? await legacyInput(connection, data, saved, values, check) : data.products
  check(Array.isArray(input), 'Expected product entries.')
  if (!legacy && ['Software', 'Hardware'].includes(values.serviceCategory) && !input.length) {
    check(
      previous?.serviceCategory === values.serviceCategory && !saved.length,
      'Select a product name.',
    )
  }
  // Only typed requests use the catalog. Older sales forms omitted Type.
  const allowManual = !legacy && !values.serviceCategory
  const lines = await resolveLines(connection, input, saved, {
    legacy, allowManual, requestType: values.requestType,
  }, validation)
  if (values.requestType === 'Warranty') {
    check(lines.length && lines.every(line => line.product), 'Enter a Warranty product name.')
    check(
      lines.every(line => line.serials.length === line.quantity),
      'Enter one serial number per Warranty unit.',
    )
  }
  return lines
}

export async function insertTicketSignature(connection, ticketId, signature) {
  await connection.execute(
    `INSERT INTO ticket_signatures
       (ticketId, strokes, signedAt, consentVersion, customerHash, summaryHash, creationKey, originalSummary)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      ticketId, JSON.stringify(signature.strokes), signature.signedAt,
      signature.consentVersion, signature.customerHash, signature.summaryHash, signature.creationKey,
      signature.originalSummary ?? null,
    ],
  )
}

export async function saveTicket(db, values, data, previousId, validation) {
  const { check } = validation
  const profile = !previousId && !values.customer && ticketProfile(values, validation.directoryCustomer)
  const connection = await db.getConnection()
  let signature
  let committing = false
  let outcome = 'unknown'
  try {
    if (profile) await lockCustomers(connection)
    await connection.beginTransaction()
    if (!previousId && values.customer) {
      // Serialize a linked creation with deletion, including reuse of an old customer ID.
      const [[customer]] = await connection.execute(
        'SELECT * FROM customers WHERE customer = ? FOR UPDATE', [values.customer],
      )
      check(
        customer?.customer === values.customer &&
          (data.customerVersion === undefined || data.customerVersion === customerVersion(customer)),
        'Customer changed or was deleted. Close the draft and select the customer again.',
        409,
      )
    }
    let saved = []
    let previous
    if (previousId) {
      const [[row]] = await connection.execute(
        `SELECT id, customer, editVersion, createdAt, date, promisedAt, requestType, serviceCategory, product, brand, model
           FROM tickets WHERE id = ? FOR UPDATE`,
        [previousId],
      )
      check(row, 'Ticket no longer exists. Refresh the page.', 404)
      validation.checkTicket(row)
      previous = row
      saved = await ticketProducts(connection, previous)
    }
    const lines = await resolveTicketProducts(connection, values, data, validation, saved, previous)
    if (
      ['Service request', 'Product sales'].includes(values.requestType) &&
      previous?.requestType === values.requestType &&
      data.serviceCategory === undefined
    ) {
      // Keep the saved Type when a form doesn't show it for this request.
      values.serviceCategory = previous.serviceCategory
    }
    const retained = lines.filter((line) => line.id)
    check(
      retained.every((line, i) => !i || retained[i - 1].lineNo < line.lineNo) &&
        retained.every((line, i) => lines[i] === line),
      'Append new products after existing entries.',
    )
    // Keep the first line compatible with existing reports and older consumers.
    for (const field of ['product', 'brand', 'model']) values[field] = lines[0]?.[field] ?? ''
    if (previousId) {
      if (!previous.customer) await protectAmbiguousHistory(connection, { ticketId: previousId })
      values.editVersion = randomBytes(16).toString('hex')
      await connection.query('UPDATE tickets SET ? WHERE id = ?', [values, previousId])
    } else {
      // Bind the signature to the final customer ID in this same transaction.
      if (profile) values.customer = await registerTicketCustomer(connection, profile, check)
      signature = validation.authorizeCreation(lines)
      values.editVersion = randomBytes(16).toString('hex')
      await connection.query('INSERT INTO tickets SET ?', [values])
      if (signature) await insertTicketSignature(connection, values.id, signature)
      const [[created]] = await connection.execute(
        'SELECT createdAt FROM tickets WHERE id = ?', [values.id],
      )
      values.createdAt = created.createdAt
    }
    if (saved[0]?.id === 0 || !isDeepStrictEqual(lines, saved)) {
      await writeLines(connection, values.id, lines, saved)
    }
    committing = true
    await connection.commit()
    outcome = 'committed'
    return lines
  } catch (error) {
    await connection.rollback()
    // A rollback after an interrupted COMMIT cannot prove that the insert failed.
    if (!committing) outcome = 'rolled-back'
    throw error
  } finally {
    if (profile) await releaseCustomers(connection)
    else connection.release()
    signature?.finish(outcome)
  }
}
