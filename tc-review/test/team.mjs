import assert from 'node:assert/strict'

async function open(origin) {
  const prefix = origin + '/api/tc/'
  const response = await fetch(prefix + 'availability')
  assert.equal(response.status, 200)
  const policy = await response.json()
  assert.equal(policy.canWrite, true)
  const headers = {
    Origin: origin,
    Cookie: response.headers.get('set-cookie').split(';')[0],
    'X-TC-Binding': policy.binding,
    'X-CSRF-Token': policy.csrf,
    'Content-Type': 'application/json',
  }
  async function request(path, body, status = 200, override = {}) {
    const result = await fetch(prefix + path, {
      method: body ? 'POST' : 'GET',
      headers: { ...headers, ...override },
      body: JSON.stringify(body),
    })
    assert.equal(result.status, status, path)
    return result.json()
  }
  return {
    headers,
    request,
    write: (expectedRevision, action, status) =>
      request('state', { expectedRevision, action }, status),
  }
}

export async function checkTeam(origin) {
  const a = await open(origin)
  const b = await open(origin)
  assert.notEqual(a.headers.Cookie, b.headers.Cookie)
  await b.request('state', undefined, 403, { Cookie: '' })
  await b.request('state', {}, 403, { 'X-CSRF-Token': a.headers['X-CSRF-Token'] })
  await a.write(0, { type: 'new-list', id: 'team', name: 'Team' })
  const schedule = { date: '2027-02-16', start: 570, duration: 60 }
  await b.write(1, {
    type: 'add-task',
    id: 'shared',
    listId: 'team',
    title: 'Shared fixture',
    priority: 'normal',
    notes: '',
    scope: 'work',
    due: null,
    repeat: 'none',
    schedule,
  })
  assert.deepEqual((await a.request('tasks/shared')).tasks[0].schedule, schedule)
  const star = { type: 'set-star', id: 'shared', star: true }
  assert.deepEqual((await a.write(2, star)).stars, ['shared'])
  assert.deepEqual((await b.request('state')).stars, [])
  await b.write(2, star, 409)
  await b.write(3, { type: 'set-complete', id: 'shared', done: true })
  assert.ok((await a.request('search?q=fixture'))[0].completedAt)
  const remove = { type: 'remove-list', id: 'team' }
  await a.write(4, remove, 400) // Completed tasks still belong to the list.
  await a.write(4, { type: 'remove-task', id: 'shared' })
  await b.write(4, remove, 409)
  const empty = await b.write(5, remove)
  assert.deepEqual(empty, { revision: 6, tasks: [], lists: [], stars: [] })
  assert.deepEqual(await a.request('state'), empty)
  await a.request('tasks/shared', undefined, 404)
  await a.write(6, { type: 'new-list', id: 'team', name: 'Reused ID' }, 400)
  const fresh = await a.write(6, { type: 'new-list', id: 'fresh', name: 'Team' })
  assert.deepEqual(fresh.lists, [{ id: 'fresh', name: 'Team' }])
  assert.deepEqual(fresh.tasks, [])
  assert.deepEqual(fresh.stars, [])
  await b.write(7, { type: 'remove-list', id: 'fresh' })
  console.log('PASS removal after task deletion, stale revision, private star and list name reuse')
  console.log('PASS two team sessions share tasks and schedules, independent stars and CSRF')
}
