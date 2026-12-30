import { productDescription, recordPageSize, validOptions } from '../shared/recordOptions.mjs'
import { categories } from '../shared/amc.mjs'

const orders = {
  '': 'issued DESC, clock DESC, contractNo DESC',
  dateAsc: 'issued, clock, contractNo',
  expiry: 'expiry, contractNo',
  expiryDesc: 'expiry DESC, contractNo',
  status: 'status, expiry, contractNo',
  az: 'name, contractNo',
  za: 'name DESC, contractNo',
}

export async function searchContracts(db, body, check) {
  const {
    term = '',
    batch = 1,
    sort = '',
    statuses = [],
    category = '',
    kind = '',
    startMonth = '',
    expiryMonth = '',
  } = body ?? {}
  check(
    validOptions('amc', { sort, statuses }) &&
      Number.isSafeInteger(batch) &&
      batch >= 1 &&
      batch <= 10000000,
    'Invalid history options.',
  )
  check(typeof term === 'string' && term.length <= 500, 'Enter a shorter search.')
  check(
    (!category || categories.includes(category)) &&
      ['', 'New', 'Existing', 'Renewal'].includes(kind),
    'Invalid AMC filter.',
  )
  const date = new Date(Date.now() + 330 * 60000).toISOString().slice(0, 10)
  const args = [date, date]
  const where = []
  if (term.trim()) {
    where.push('LOCATE(LOWER(?), LOWER(CONCAT_WS(CHAR(10),contractNo,name,products,brands)))>0')
    args.push(term.trim())
  }
  if (statuses.length) {
    where.push('status IN (?)')
    args.push(statuses)
  }
  for (const [column, value] of [
    ['category', category],
    ['kind', kind],
  ]) {
    if (value) {
      where.push(column + '=?')
      args.push(value)
    }
  }
  for (const [column, value] of [
    ['startDate', startMonth],
    ['expiry', expiryMonth],
  ]) {
    if (!value) continue
    check(
      typeof value === 'string' && /^\d{4}-(0[1-9]|1[0-2])$/.test(value),
      'Choose a valid month.',
    )
    where.push('LEFT(' + column + ',7)=?')
    args.push(value)
  }
  // Keep signature data and the signed PDF out of list reads.
  const [records] = await db.query(
    `
    SELECT ticketId,contractNo,revision,name,items,category,startDate,expiry,status,COUNT(*) OVER() AS total
    FROM (
      SELECT contracts.*, CASE WHEN startDate>? THEN 'Upcoming' WHEN expiry<? THEN 'Expired' ELSE 'Active' END AS status
      FROM (
        SELECT ticketId,contractNo,revision,
          JSON_UNQUOTE(JSON_EXTRACT(details,'$.customer.name')) AS name,
          JSON_EXTRACT(details,'$.items[*].description') AS products,
          JSON_EXTRACT(details,'$.items[*].brand') AS brands,
          JSON_EXTRACT(details,'$.items') AS items,
          JSON_UNQUOTE(JSON_EXTRACT(details,'$.category')) AS category,
          JSON_UNQUOTE(JSON_EXTRACT(details,'$.type')) AS kind,
          JSON_UNQUOTE(JSON_EXTRACT(details,'$.start')) AS startDate,
          JSON_UNQUOTE(JSON_EXTRACT(details,'$.expiry')) AS expiry,
          JSON_UNQUOTE(JSON_EXTRACT(details,'$.date')) AS issued,
          JSON_UNQUOTE(JSON_EXTRACT(details,'$.time')) AS clock
        FROM amc_contracts
        WHERE JSON_EXTRACT(details, '$.deletedAt') IS NULL
      ) contracts
    ) history
    ${where.length ? 'WHERE ' + where.join(' AND ') : ''}
    ORDER BY ${orders[sort]} LIMIT ? OFFSET ?`,
    [...args, recordPageSize, (batch - 1) * recordPageSize],
  )
  return {
    total: Number(records[0]?.total || 0),
    rows: records.map(({ total, items, ...row }) => ({
      ...row,
      products: (Array.isArray(items) ? items : JSON.parse(items)).map(productDescription),
    })),
  }
}
