import { apply, requireThat, visible } from './policy.mjs'
import { isTeamBoard } from './team.mjs'
import { applyR2 } from './r2Operations.mjs'
import { withCalendarData } from './r2Storage.mjs'
import { visibleTasks } from '../../shared/tc/model.mjs'

const scope = 'workspace=? AND member_ref=?'
// Active list positions are 0–99. Reserve the high bit of the existing unsigned
// position for archives, retaining the original position, ID, name and foreign keys.
const archivedList = 2 ** 31

async function readContents(db, owner, positions) {
  const [lists] = await db.execute(
    'SELECT id,name FROM tc_lists WHERE ' + scope + ' AND position < ? ORDER BY position',
    [...owner, archivedList],
  )
  const [tasks] = await db.execute(
    'SELECT id,list_id AS listId,position,details FROM tc_tasks WHERE ' +
      scope +
      " AND JSON_VALUE(details,'$.deletedAt') IS NULL ORDER BY position",
    owner,
  )
  if (positions) for (const t of tasks) positions.set(t.id, t.position)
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

async function load(db, owner, actor, mutation, { includeStars = true, pendingReads }, positions) {
  const [[head]] = await db.execute(
    'SELECT revision FROM tc_revisions WHERE ' + scope + (mutation ? ' FOR UPDATE' : ''),
    owner,
  )
  if (mutation) requireThat(head?.revision === mutation.expectedRevision, 409)
  if (!head) return { revision: 0, lists: [], tasks: [], stars: [] }

  const contents =
    pendingReads && !mutation
      ? await readVersion(db, owner, head.revision, pendingReads)
      : await readContents(db, owner, positions)
  const state = { revision: head.revision, ...contents, stars: [] }
  // Keep hidden descendants out of edits, moves and reorders as well as responses.
  if (mutation) state.tasks = visibleTasks(state)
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

async function persist(db, owner, actor, old, next, taskPositions) {
  const write = (sql, ...values) => db.execute(sql, [...owner, ...values])
  const lists = new Set(next.lists.map((l) => l.id))
  const positions = []
  const previousLists = new Map(old.lists.map((list, i) => [list.id, { list, i }]))
  for (const list of old.lists)
    if (!lists.has(list.id))
      await write('UPDATE tc_lists SET position=position+' + archivedList + ' WHERE ' + scope + ' AND id=?', list.id)
  for (const [i, list] of next.lists.entries()) {
    const prev = previousLists.get(list.id)
    if (prev?.list.name === list.name) {
      if (prev.i !== i) positions.push([list.id, i])
      continue
    }
    if (prev) {
      await db.execute('UPDATE tc_lists SET position=?,name=? WHERE ' + scope + ' AND id=?',
        [i, list.name, ...owner, list.id])
    } else {
      await write('INSERT INTO tc_lists(workspace,member_ref,id,position,name) VALUES(?,?,?,?,?)',
        list.id, i, list.name)
    }
  }
  await reorder(db, owner, 'tc_lists', positions)
  const moves = []
  // Deleted records leave gaps. Reuse the active slots in order so a move or
  // append never changes a retained row or collides with the last active task.
  const slots = old.tasks.map(t => taskPositions.get(t.id))
  const previousTasks = new Map(old.tasks.map((task, i) => [task.id, { task, i }]))
  for (const [i, t] of next.tasks.entries()) {
    const prev = previousTasks.get(t.id)
    const position = slots[i] ?? (slots.at(-1) ?? -1) + 1
    if (prev && JSON.stringify(prev.task) === JSON.stringify(t)) {
      if (prev.i !== i) moves.push([t.id, position])
      continue
    }
    const { id, listId, ...details } = t
    if (prev) {
      await db.execute('UPDATE tc_tasks SET list_id=?,position=?,details=? WHERE ' + scope + ' AND id=?',
        [listId, position, JSON.stringify(details), ...owner, id])
    } else {
      await write('INSERT INTO tc_tasks(workspace,member_ref,id,list_id,position,details) VALUES(?,?,?,?,?,?)',
        id, listId, position, JSON.stringify(details))
    }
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
  const r2 = options.r2 === true
  if (r2) {
    requireThat(options.sharedR2 === true ? isTeamBoard(identity) : identity.board === undefined, 403)
  }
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
    const taskPositions = mutation ? new Map() : null
    let state = await load(db, owner, identity.member, mutation, options, taskPositions)
    if (mutation) {
      const next = r2
        ? await applyR2(db, owner, state, mutation.action, identity.zone)
        : apply(state, mutation.action)
      const [cas] = await db.execute(
        'UPDATE tc_revisions SET revision=revision+1 WHERE ' + scope + ' AND revision=?',
        [...owner, state.revision],
      )
      requireThat(cas.affectedRows === 1, 409)
      if (next) await persist(db, owner, identity.member, state, next, taskPositions)
      state = next ?? { ...state, revision: state.revision + 1 }
    }
    const result = visible(state)
    // Search and dashboard projections are task-only and never include calendar metadata.
    if (r2 && options.includeStars !== false) await withCalendarData(db, owner, result)
    await recheck()
    await db.commit()
    return result
  } catch (error) {
    await db.rollback()
    // Plain inserts protect historical IDs even though the board no longer loads them.
    if (error.code === 'ER_DUP_ENTRY') requireThat(false)
    throw error
  } finally {
    db.release()
  }
}
