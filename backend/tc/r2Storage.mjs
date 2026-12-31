import { isTaskDate } from '../../shared/tc/model.mjs'
import { requireThat } from './policy.mjs'

const scope = 'workspace=? AND member_ref=?'

// Read in the same transaction as the task revision, after filtering hidden tasks.
// DATE text avoids applying the server machine's timezone to workspace calendar days.
export async function withCalendarData(db, owner, state) {
  const [holds] = await db.execute(
    `SELECT id,title,CAST(calendar_date AS CHAR) AS day,start_minute,duration_minute
     FROM tc_hold WHERE ${scope} ORDER BY calendar_date,start_minute,id`, owner)
  state.holds = holds.map(({ id, title, day, start_minute, duration_minute }) => ({
    id, title, schedule: { date: day, start: start_minute, duration: duration_minute },
  }))
  if (state.tasks.length) {
    const tasks = new Map(state.tasks.map(item => [item.id, item]))
    const [rows] = await db.query(
      `SELECT task_id,CAST(reminder_date AS CHAR) AS day,minute
       FROM tc_reminder WHERE ${scope} AND task_id IN (?)`, [...owner, [...tasks.keys()]])
    for (const row of rows) {
      const item = tasks.get(row.task_id)
      if (item) item.reminder = { date: row.day, minute: row.minute }
    }
  }
  return state
}

export async function saveReminder(db, owner, action) {
  const key = [...owner, action.id]
  if (action.type === 'clear-reminder') {
    await db.execute(`DELETE FROM tc_reminder WHERE ${scope} AND task_id=?`, key)
    return
  }
  await db.execute(
    `INSERT INTO tc_reminder(workspace,member_ref,task_id,reminder_date,minute)
     VALUES(?,?,?,?,?) ON DUPLICATE KEY UPDATE reminder_date=VALUES(reminder_date),minute=VALUES(minute)`,
    [...key, action.date, action.minute])
}

export async function saveHold(db, owner, action) {
  const key = [...owner, action.id]
  if (action.type === 'remove-hold') {
    const [result] = await db.execute(`DELETE FROM tc_hold WHERE ${scope} AND id=?`, key)
    requireThat(result.affectedRows === 1, 404)
    return
  }

  const { title, schedule, intent } = action
  requireThat(typeof title === 'string' && title.trim().length >= 1 && title.trim().length <= 160)
  requireThat(schedule && isTaskDate(schedule.date) &&
    Number.isInteger(schedule.start) && schedule.start >= 0 && schedule.start < 1440 &&
    Number.isInteger(schedule.duration) && schedule.duration >= 1 && schedule.duration <= 1440)
  const [[old]] = await db.execute(
    `SELECT title,duration_minute FROM tc_hold WHERE ${scope} AND id=? FOR UPDATE`, key)
  if (intent === 'move' || intent === 'edit') requireThat(old, 404)
  if (intent === 'move')
    requireThat(old.title === title.trim() && old.duration_minute === schedule.duration)
  const values = [title.trim(), schedule.date, schedule.start, schedule.duration]
  if (old) {
    await db.execute(
      `UPDATE tc_hold SET title=?,calendar_date=?,start_minute=?,duration_minute=?
       WHERE ${scope} AND id=?`, [...values, ...key])
  } else {
    await db.execute(
      `INSERT INTO tc_hold(workspace,member_ref,id,title,calendar_date,start_minute,duration_minute)
       VALUES(?,?,?,?,?,?,?)`, [...key, ...values])
  }
}
