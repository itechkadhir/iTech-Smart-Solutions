// Existing installations can still have the original status on older records.
// Project it on reads without rewriting signed tickets or their version keys.
export const ticketStatusSql = "CASE t.status WHEN 'New' THEN 'Pending' ELSE t.status END"

// Only static SQL expressions enter ORDER BY. Every client value is a parameter.
export function ticketFilters({ statuses, priorities }, bind) {
  const tests = []
  for (const [field, selected] of [
    [ticketStatusSql, statuses],
    ['t.priority', priorities],
  ]) {
    if (selected?.length) tests.push(`${field} IN (${selected.map(bind).join(',')})`)
  }
  return tests
}

export function ticketOrder(sort, activity = false) {
  const fields = []
  const add = (expression, direction = 'DESC') => fields.push([expression, direction])
  if (sort === 'az' || sort === 'za') {
    add("TRIM(t.name) = ''", 'ASC')
    add('LOWER(TRIM(t.name))', sort === 'az' ? 'ASC' : 'DESC')
  }
  if (sort === 'priority')
    add("CASE t.priority WHEN 'High' THEN 0 WHEN 'Normal' THEN 1 ELSE 2 END", 'ASC')
  if (sort === 'status') add("CASE t.status WHEN 'Completed' THEN 2 ELSE 1 END", 'ASC')
  if (sort !== 'latest' && sort !== 'oldest')
    add('t.date', sort === 'dateAsc' ? 'ASC' : 'DESC')
  if (sort === 'oldest') add('t.createdAt IS NULL', 'ASC')
  add('t.createdAt', sort === 'oldest' ? 'ASC' : 'DESC')
  add('t.id', activity ? 'DESC' : 'ASC')
  return fields
}

export function orderBy(fields) {
  return fields.map(([column, direction]) => column + ' ' + direction).join(', ')
}

// Seek past the complete previous key, including its unique final tie-breaker.
export function seekAfter(fields, cursor, bind) {
  function step(index) {
    const [column, direction] = fields[index]
    const value = cursor[index]
    const descending = direction === 'DESC'
    let after = 'FALSE'
    if (value !== null) {
      after = `(${column}) ${descending ? '<' : '>'} ${bind(value)}`
      if (column === 't.createdAt' && descending) after += ' OR t.createdAt IS NULL'
    }
    if (index === fields.length - 1) return after
    return `(${after} OR ((${column}) <=> ${bind(value)} AND ${step(index + 1)}))`
  }
  return step(0)
}
