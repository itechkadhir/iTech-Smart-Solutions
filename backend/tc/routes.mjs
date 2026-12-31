import { timingSafeEqual } from 'node:crypto'
import { Router, json } from 'express'
import { search, today, weekSegments } from '../../shared/tc/model.mjs'
import { projectTasks } from '../../shared/tc/presentation.mjs'
import { validOptions } from '../../shared/recordOptions.mjs'
import { board } from './store.mjs'
import { checkRequest, requireThat, validId } from './policy.mjs'

function matches(value, expected) {
  return (
    typeof value === 'string' &&
    Buffer.byteLength(value) === Buffer.byteLength(expected) &&
    timingSafeEqual(Buffer.from(value), Buffer.from(expected))
  )
}

export function tasksCalendar({ pool, enabled = () => false, resolveAccess, origin, r2, sharedR2 } = {}) {
  const router = Router({ caseSensitive: true, strict: true })
  const rates = new Map()
  const pendingReads = new Map()
  function limit(binding) {
    const now = Date.now()
    // Fixed-duration buckets are inserted in expiry order.
    for (const [id, bucket] of rates) {
      if (now < bucket.until) break
      rates.delete(id)
    }
    let rate = rates.get(binding)
    if (!rate || now >= rate.until) {
      rates.delete(binding)
      requireThat(rates.size < 4096, 429)
      rate = { until: now + 60000, count: 0 }
      rates.set(binding, rate)
    }
    requireThat(++rate.count <= 180, 429)
  }

  async function access(req) {
    requireThat(enabled() === true && !!resolveAccess && !!pool && !!origin, 404)
    const allowed =
      origin instanceof Set ? origin.has(req.headers.origin) : req.headers.origin === origin
    requireThat(!req.headers.origin || allowed, 403)
    requireThat(
      !req.headers['sec-fetch-site'] || req.headers['sec-fetch-site'] === 'same-origin',
      403,
    )
    const auth = await resolveAccess(req)
    requireThat(
      auth &&
        auth.active === true &&
        Array.isArray(auth.permissions) &&
        auth.permissions.includes('tc:read'),
      403,
    )
    requireThat(
      [auth.member, auth.workspace, auth.binding, auth.csrf].every(
        (v) => typeof v === 'string' && /^[a-zA-Z0-9_-]{16,128}$/.test(v),
      ),
      403,
    )
    requireThat(typeof auth.zone === 'string' && auth.zone, 403)
    if (req.path !== '/availability')
      requireThat(matches(req.get('X-TC-Binding'), auth.binding), 403)
    if (req.method === 'POST') {
      requireThat(
        auth.permissions.includes('tc:write') &&
          allowed &&
          matches(req.get('X-CSRF-Token'), auth.csrf),
        403,
      )
      requireThat(req.is('application/json'), 415)
    }
    return { ...auth }
  }
  router.use(async (req, res, next) => {
    res.set('Cache-Control', 'no-store')
    const auth = await access(req)
    limit(auth.binding)
    requireThat(req.method === 'GET' || req.method === 'POST', 405)
    const query = req.query
    if (Object.keys(query).length) {
      requireThat(req.method === 'GET' && ['/search', '/state'].includes(req.path), 400)
      const keys = ['sort', 'statuses', 'priorities', req.path === '/search' ? 'q' : 'revision']
      for (const [key, value] of Object.entries(query))
        requireThat(keys.includes(key) && typeof value === 'string', 400)
      const options = {
        sort: query.sort,
        priorities: query.priorities?.split(','),
        statuses: query.statuses?.split(','),
      }
      requireThat(validOptions('tasks', options), 400)
      requireThat(query.revision === undefined || /^\d+$/.test(query.revision), 400)
      res.locals.options = options
    }
    res.locals.tc = auth
    next()
  })
  function scoped(req, res, mutation, options) {
    async function recheck() {
      const current = await access(req)
      for (const k of ['member', 'workspace', 'binding', 'zone', 'board'])
        requireThat(current[k] === res.locals.tc[k], 403)
    }
    return board(pool, res.locals.tc, mutation, recheck, {
      ...options, pendingReads, r2: r2 === true, sharedR2: sharedR2 === true,
    })
  }
  router.get('/availability', (req, res) => {
    const { binding, zone, csrf, permissions } = res.locals.tc
    res.json({
      enabled: true,
      ...(r2 === true ? { r2: true } : {}),
      binding,
      zone,
      csrf,
      canWrite: permissions.includes('tc:write'),
    })
  })
  router.get('/today', async (req, res) => {
    const data = await scoped(req, res, null, { includeStars: false })
    const lists = new Map(data.lists.map(list => [list.id, list.name]))
    const entries = weekSegments(data, today(res.locals.tc.zone), 1)
      .sort((a, b) => (a.start ?? -1) - (b.start ?? -1))
      .slice(0, 3)
      .map(({ task, start }) => ({
        id: task.id, title: task.title, list: lists.get(task.listId), start,
      }))
    res.json(entries)
  })
  router.get('/state', async (req, res) => {
    const data = await scoped(req, res)
    if (!res.locals.options) return res.json(data)
    const ids = projectTasks(data.tasks, res.locals.options).map((task) => task.id)
    const current = String(data.revision) === req.query.revision
    res.json({ ids, board: current ? undefined : data })
  })
  router.get('/tasks/:id', async (req, res) => {
    const data = await scoped(req, res)
    requireThat(validId(req.params.id) && data.tasks.some((t) => t.id === req.params.id), 404)
    res.json(data)
  })
  router.get('/search', async (req, res) => {
    const q = req.query.q
    requireThat(typeof q === 'string' && q.length <= 200 && q.trim(), 400)
    const data = await scoped(req, res, null, { includeStars: false })
    const names = new Map(data.lists.map((l) => [l.id, l.name]))
    const candidates = projectTasks(data.tasks, res.locals.options)
    res.json(
      search(data, q, names, candidates).map(({ id, title, listId, completedAt }) => ({
        id,
        title,
        completedAt,
        listName: names.get(listId),
      })),
    )
  })
  router.post('/state', json({ limit: '64kb', inflate: false }), async (req, res) => {
    checkRequest(req.body, r2)
    res.json(await scoped(req, res, req.body))
  })
  router.use((req, res) => res.sendStatus(404))
  router.use((err, req, res, _next) => {
    const code = err.tcStatus ?? ([400, 413, 415].includes(err.status) ? err.status : 503)
    res
      .status(code)
      .json({ error: code === 409 ? 'Revision conflict' : 'Operation unavailable' })
  })
  return router
}
