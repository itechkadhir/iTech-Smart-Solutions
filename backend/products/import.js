import { createHash } from 'node:crypto'
import { transaction } from '../recordVersions.js'

export function productFields(data, { read, check }, service = false, allowBlank = false) {
  const department = read(data, 'department', 100).replace(/\s+/g, ' ')
  const productGroup = read(data, 'productGroup', 100)
  const classificationType = read(data, 'classificationType', 3)
  const classificationCode = read(data, 'classificationCode', 8)
  check(allowBlank || department, 'Enter a department.')
  if (service) check(classificationType === 'SAC' && !productGroup, 'Services require an SAC code and no product group.')
  check(['HSN', 'SAC'].includes(classificationType), 'Choose HSN or SAC.')
  check((allowBlank && !classificationCode) || /^\d{4}(\d{2}){0,2}$/.test(classificationCode), 'Enter a code of 4, 6 or 8 digits.')
  return { department, productGroup, classificationCode, classificationType }
}

const key = item => JSON.stringify([item.department, item.name]).toLowerCase()

export async function importProducts(db, body, validators, service = false) {
  const { check, read } = validators
  const table = service ? 'service_catalog' : 'products'
  const rows = service ? body?.services : body?.products
  const confirm = body?.confirm
  check(Array.isArray(rows) && rows.length && rows.length <= 5000,
    'Choose a worksheet with 1 to 5,000 ' + (service ? 'services.' : 'products.'))
  const items = rows.map(item => {
    const name = read(item, 'name')
    check(name, service ? 'A service name is missing.' : 'A product name is missing.')
    return { name, ...productFields(item, validators, service) }
  })

  return transaction(db, async connection => {
    const [existing] = await connection.query(
      `SELECT name, department, productGroup, classificationCode, classificationType, deletedAt, displayOrder
       FROM ?? ORDER BY id${confirm ? ' FOR UPDATE' : ''}`, [table],
    )
    const catalog = new Map(existing.map(item => [key(item), item]))
    const inserts = []
    const statuses = items.map(item => {
      const id = key(item)
      const prior = catalog.get(id)
      if (prior?.deletedAt) return 'Archived'
      if (prior) {
        return prior.classificationCode === item.classificationCode &&
          prior.classificationType === item.classificationType && prior.productGroup === item.productGroup
          ? 'Unchanged' : 'Conflict'
      }
      catalog.set(id, item)
      inserts.push(item)
      return 'New'
    })
    const version = createHash('sha256').update(service ? 'services:' : '').update(JSON.stringify([items, statuses])).digest('hex')
    if (!confirm) return { statuses, version }
    check(confirm === version, 'The catalog changed. Preview this file again.', 409)
    check(!statuses.includes('Conflict'), 'Resolve conflicting rows before importing.', 409)
    let position = existing.reduce((n, item) => Math.max(n, item.displayOrder), 0)
    if (inserts.length) {
      await connection.query(
        `INSERT INTO ?? (name, department, productGroup, classificationCode, classificationType,
          description, displayOrder) VALUES ?`,
        [table, inserts.map(p => [p.name, p.department, p.productGroup, p.classificationCode,
          p.classificationType, '', ++position])],
      )
    }
    return { imported: inserts.length, skipped: items.length - inserts.length }
  })
}
