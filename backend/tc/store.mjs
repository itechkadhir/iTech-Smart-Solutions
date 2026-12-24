import { apply, requireThat, visible } from './policy.mjs'

const scope = 'workspace=? AND member_ref=?'

// Active positions are zero-based and bounded by the 100-list limit. Reserve
// the maximum unsigned position for removed lists that still own deleted tasks.
const removedListPosition = 4294967295

async function readContents(db, owner) {
  const [lists] = await db.execute(
    'SELECT id,name FROM tc_lists WHERE ' + scope + ' AND position <> ? ORDER BY position',
    [...owner, removedListPosition],
  )
  const [tasks] = await db.execute(
    'SELECT id,list_id AS listId, details FROM tc_tasks WHERE ' +
      scope +
      ' ORDER BY position',
    owner,
  )
  return {
    lists,
    tasks: tasks.map(({ id, listId, details }) => ({
      ...(typeof details === 'string' ? JSON.parse(details) : details),
      id,
      listId,
    })),
  }
}

// Each reader has already selected its revision in its own repeatable-read transaction.
// Only overlapping reads of the same board version share list and task queries.
async function readVersion(db, owner, revision, pending) {
  const key = JSON.stringify([...owner, revision])
  const active = pending.get(key)
  if (active) return active

  const loading = readContents(db, owner)
  pending.set(key, loading)
  try {
    return await loading
  } finally {
    pending.delete(key)
  }
}

async function load(db, owner, actor, mutation, { includeStars = true, pendingReads, recent }) {
  const [[head]] = await db.execute(
    'SELECT revision FROM tc_revisions WHERE ' + scope + (mutation ? ' FOR UPDATE' : ''),
    owner,
  )
  if (mutation) requireThat(head?.revision === mutation.expectedRevision, 409)
  if (!head) return { revision: 0, lists: [], tasks: [], stars: [] }

  // Every mutation still reads and locks the revision. Cache only immutable
  // board content from a committed transaction, never permissions or stars.
  const key = JSON.stringify([...owner, head.revision])
  let contents = recent?.key === key && recent.until > Date.now() ? recent.contents : null
  if (!contents) {
    contents = pendingReads && !mutation
      ? await readVersion(db, owner, head.revision, pendingReads)
      : await readContents(db, owner)
  }
  const state = { revision: head.revision, ...contents, stars: [] }
  if (mutation || includeStars) {
    const [stars] = await db.execute(
      'SELECT task_id FROM tc_stars WHERE ' + scope + ' AND actor_ref=?',
      [...owner, actor],
    )
    state.stars = stars.map((row) => row.task_id)
  }
  return state
}

// Only pure position changes enter these batches. The caller holds the revision lock.
async function reorder(db, owner, table, changes) {
  for (let start = 0; start < changes.length; start += 128) {
    const chunk = changes.slice(start, start + 128)
    const cases = chunk.map(() => 'WHEN ? THEN ?').join(' ')
    await db.query(
      `UPDATE ${table} SET position=CASE id ${cases} ELSE position END
       WHERE ${scope} AND id IN (?)`,
      [...chunk.flat(), ...owner, chunk.map(([id]) => id)],
    )
  }
}

async function persist(db, owner, actor, old, next) {
  const write = (sql, ...values) => db.execute(sql, [...owner, ...values])
  const lists = new Set(next.lists.map((l) => l.id))
  const positions = []
  const previousLists = new Map(old.lists.map((list, i) => [list.id, { list, i }]))
  for (const list of old.lists) {
    if (lists.has(list.id)) continue
    // Keep the task and star foreign keys intact when only deleted entries remain.
    if (old.tasks.some((task) => task.listId === list.id)) {
      await db.execute(
        'UPDATE tc_lists SET position=? WHERE ' + scope + ' AND id=?',
        [removedListPosition, ...owner, list.id],
      )
    } else {
      await write('DELETE FROM tc_lists WHERE ' + scope + ' AND id=?', list.id)
    }
  }
  for (const [i, list] of next.lists.entries()) {
    const prev = previousLists.get(list.id)
    if (prev?.list.name === list.name) {
      if (prev.i !== i) positions.push([list.id, i])
      continue
    }
    await write(
      `INSERT INTO tc_lists(workspace,member_ref,id,position,name) VALUES(?,?,?,?,?)
  ON DUPLICATE KEY UPDATE position=VALUES(position),name=VALUES(name)`,
      list.id,
      i,
      list.name,
    )
  }
  await reorder(db, owner, 'tc_lists', positions)
  const moves = []
  const previousTasks = new Map(old.tasks.map((task, i) => [task.id, { task, i }]))
  for (const [i, t] of next.tasks.entries()) {
    const prev = previousTasks.get(t.id)
    if (prev && JSON.stringify(prev.task) === JSON.stringify(t)) {
      if (prev.i !== i) moves.push([t.id, i])
      continue
    }
    const { id, listId, ...details } = t
    await write(
      `INSERT INTO tc_tasks(workspace,member_ref,id,list_id,position,details) VALUES(?,?,?,?,?,?)
    ON DUPLICATE KEY UPDATE list_id=VALUES(list_id),position=VALUES(position),details=VALUES(details)`,
      id,
      listId,
      i,
      JSON.stringify(details),
    )
  }
  await reorder(db, owner, 'tc_tasks', moves)
  const oldStars = new Set(old.stars)
  const nextStars = new Set(next.stars)
  for (const id of oldStars)
    if (!nextStars.has(id))
      await write(
        'DELETE FROM tc_stars WHERE ' + scope + ' AND task_id=? AND actor_ref=?',
        id,
        actor,
      )
  for (const id of nextStars)
    if (!oldStars.has(id))
      await write(
        'INSERT INTO tc_stars(workspace,member_ref,task_id,actor_ref) VALUES(?,?,?,?)',
        id,
        actor,
      )
}

export async function board(pool, identity, mutation, recheck, options = {}) {
  // Only the server resolver can grant membership in a shared board.
  const owner = [identity.workspace, identity.board ?? identity.member]
  const db = await pool.getConnection()
  try {
    await db.query('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ')
    await db.beginTransaction()
    // Only a first edit can need a new revision row. Existing boards lock it in load().
    if (mutation?.expectedRevision === 0)
      await db.execute(
        `INSERT INTO tc_revisions(workspace,member_ref) VALUES(?,?)
   ON DUPLICATE KEY UPDATE revision=revision`,
        owner,
      )
    let state = await load(db, owner, identity.member, mutation, options)
    if (mutation) {
      const next = apply(state, mutation.action)
      const [cas] = await db.execute(
        'UPDATE tc_revisions SET revision=revision+1 WHERE ' + scope + ' AND revision=?',
        [...owner, state.revision],
      )
      requireThat(cas.affectedRows === 1, 409)
      await persist(db, owner, identity.member, state, next)
      state = next
    }
    await recheck()
    await db.commit()
    if (mutation && (state.tasks.length >= 1800 || state.lists.length >= 90)) {
      console.warn(JSON.stringify({
        event: 'board-near-capacity', tasks: state.tasks.length, lists: state.lists.length,
      }))
    }
    if (options.recent && state.revision > 0) {
      const key = JSON.stringify([...owner, state.revision])
      if (options.recent.key !== key || options.recent.until <= Date.now()) {
        options.recent.key = key
        options.recent.contents = { lists: state.lists, tasks: state.tasks }
        options.recent.until = Date.now() + 5000
      }
    }
    return visible(state)
  } catch (error) {
    await db.rollback()
    throw error
  } finally {
    db.release()
  }
}
