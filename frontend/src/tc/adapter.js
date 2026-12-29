const prefix = '/api/tc'

function queryFor(params, { sort, priorities, statuses } = {}) {
  const query = new URLSearchParams(params)
  if (sort) query.set('sort', sort)
  if (priorities?.length) query.set('priorities', priorities.join(','))
  if (statuses?.length) query.set('statuses', statuses.join(','))
  return query
}

export const reconnecting = 'Reconnecting… Saving is paused.'

async function request(path, { signal, ...options } = {}) {
  const timeout = AbortSignal.timeout(path === '/availability' ? 15000 : 30000)
  let status
  try {
    const response = await fetch(prefix + path, {
      mode: 'same-origin',
      credentials: 'same-origin',
      cache: 'no-store',
      redirect: 'error',
      ...options,
      signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
    })
    if (response.ok) return await response.json()
    status = response.status
  } catch (error) {
    if (signal?.aborted) throw error
    // A missing or truncated reply can follow a successful write.
    status = 0
  }
  const conflict = status === 409
  const transient = !status || status === 408 || status === 429 || status >= 500
  const error = new Error(
    conflict ? 'The board changed. Review the refreshed view.' : 'Operation unavailable.',
  )
  error.status = status
  error.code = conflict ? 'conflict' : transient ? 'transient' : 'request'
  throw error
}

async function fetchPolicy() {
  const policy = await request('/availability')
  if (policy.enabled !== true || !policy.binding || !policy.csrf || !policy.zone)
    throw Error('Feature unavailable')
  return policy
}

// Concurrent mounts must share the first session cookie and its binding.
let pendingPolicy
export function availability(fresh = false) {
  if (!pendingPolicy || fresh) {
    const next = fetchPolicy().finally(() => {
      if (pendingPolicy === next) pendingPolicy = undefined
    })
    pendingPolicy = next
  }
  return pendingPolicy
}

export function adapterFor(policy, revoke, signal) {
  const headers = { 'X-TC-Binding': policy.binding }
  async function send(path, options) {
    try {
      return await request(path, { signal, headers, ...options })
    } catch (error) {
      const missingTask = error.status === 404 && path.startsWith('/tasks/')
      if (!signal.aborted && !missingTask && [401, 403, 404].includes(error.status))
        revoke()
      throw error
    }
  }
  return {
    getToday: () => send('/today'),
    getState: () => send('/state'),
    openTask(id) {
      if (!/^[a-zA-Z0-9_-]{1,80}$/.test(id)) throw Error('Invalid reference')
      return send('/tasks/' + id)
    },
    project: (options, revision) => send('/state?' + queryFor({ revision }, options)),
    search: (terms, options) => send('/search?' + queryFor({ q: terms.trim() }, options)),
    async mutate(body) {
      if (policy.connection?.paused)
        throw Object.assign(new Error(reconnecting), { code: 'paused' })
      return send('/state', {
        method: 'POST',
        headers: {
          ...headers,
          'Content-Type': 'application/json',
          'X-CSRF-Token': policy.csrf,
        },
        body: JSON.stringify(body),
      })
    },
  }
}
