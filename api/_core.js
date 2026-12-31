const { randomInt, createHmac } = require('crypto')
const ABC = '23456789abcdefghjkmnpqrstvwxyz'
const random = () => Array.from({ length: 8 }, () => ABC[randomInt(30)]).join('')
const ticketText = c => (c.slice(0, 4) + '-' + c.slice(4)).toUpperCase()
const clean = c => String(c ?? '').toLowerCase().replace(/[^a-z0-9]/g, '')
const whole = (v, max) => Number.isInteger(v) && v >= 0 && v <= max
const fail = (status, error) => Object.assign(new Error(error), { status })

const LIMITS = { report: 10, unsafe: 30, miss: 20, add: 20, login: 10, name: 30, join: 5 }
const busy = async (db, who, what) =>
  (await db.query("select count(*)::int n from hits where who = $1 and what = $2 and at > now() - interval '10 minutes'", [who, what])).rows[0].n >= LIMITS[what]
const count = (db, who, what) => db.query('insert into hits (who, what) values ($1, $2)', [who, what])
const guard = async (db, who, what) => { if (await busy(db, who, what)) throw fail(429, 'Too many tries. Wait ten minutes.') }

async function go(db, { who }, { code }) {
  await guard(db, who, 'miss')
  const c = clean(code), r = c.length === 8 && (await db.query('select stop, platform, issue from links where code = $1', [c])).rows[0]
  if (!r) { await count(db, who, 'miss'); throw fail(404, 'No stop has that code.') }
  return r
}

async function ticket(db, { who }, { code }) {
  await guard(db, who, 'miss')
  const c = clean(code), r = c.length === 8 && (await db.query('select r.stop, r.platform, r.issue, r.answer, riders, status, t.created_at, seen_at, crew_at, fixed_at, l.code share, coalesce(t.note, t.name, t.phone, t.email, t.photo) is not null added, t.ref from tickets t join reports r on r.id = t.report_id left join links l on (l.stop, l.platform, l.issue) = (r.stop, r.platform, r.issue) where t.code = $1', [c])).rows[0]
  if (!r) { await count(db, who, 'miss'); throw fail(404, 'No report has that code.') }
  return r
}

async function report(db, { who, near, rider }, { stop, platform = 0, issue, answer }) {
  if (typeof stop !== 'string' || stop.length > 80 || !whole(platform, 1) || !whole(issue, 6) || !whole(answer, 2)) throw fail(400, 'That report is not complete.')
  const unsafe = issue === 4, what = unsafe ? 'unsafe' : 'report'
  await guard(db, who, what)
  if (!unsafe && (await db.query('select 1 from blocks where who = $1', [who])).rows.length) throw fail(403, 'Reports from this network are paused. You can still send “I feel unsafe”.')
  const link = (await db.query(unsafe
    ? 'select null code from links where stop = $1 and platform = $2 limit 1'
    : 'select code from links where stop = $1 and platform = $2 and issue = $3', unsafe ? [stop, platform] : [stop, platform, issue])).rows[0]
  if (!link) throw fail(400, 'That stop or problem does not exist.')
  await count(db, who, what)
  const code = random(), me = !unsafe && await riders.session(db, rider)
  const r = (await db.query(`with r as (
      insert into reports (stop, platform, issue, answer) values ($1, $2, $3, $4)
      on conflict (stop, platform, issue) where status < 3 and issue <> 4
      do update set riders = reports.riders + 1, answer = greatest(reports.answer, excluded.answer)
      returning id, riders, status
    ), t as (insert into tickets (code, report_id, answer, who, near, rider) select $5, id, $4, $6, $7, $8::bigint from r)
    select riders, status from r`, [stop, platform, issue, answer, code, who, near, me ? me.id : null])).rows[0]
  return { ticket: ticketText(code), share: link.code, riders: r.riders, status: r.status, linked: !!me }
}

// Takes one rider's report back. Once staff have opened it, the last rider can't make it disappear.
async function undo(db, { who }, { code }) {
  await guard(db, who, 'miss')
  const { rows } = await db.query(`with t as (
      delete from tickets t using reports r where t.code = $1 and r.id = t.report_id and (r.status = 0 or r.riders > 1) and r.status < 3 returning r.id
    ), gone as (
      delete from reports where id in (select id from t) and riders = 1
    ), less as (
      update reports r set riders = riders - 1, answer = coalesce((select max(answer) from tickets where report_id = r.id and code <> $1), answer)
      where id in (select id from t) and riders > 1
    ) select id from t`, [clean(code)])
  if (!rows.length) { await count(db, who, 'miss'); throw fail(404, 'That report can’t be undone any more.') }
  return { ok: true }
}

// A rider's note, photo and contact details. Only signed-in staff can read them back.
async function add(db, { who }, input) {
  await guard(db, who, 'add')
  await count(db, who, 'add')
  const v = [['note', 160], ['name', 40], ['phone', 20], ['email', 60]].map(([k, max]) => {
    const x = typeof input[k] === 'string' ? input[k].trim() : ''
    if (x.length > max) throw fail(400, 'That is too long.')
    return x || null
  })
  if (v[3] && !/^\S+@\S+\.\S+$/.test(v[3])) throw fail(400, 'That isn’t a full email. Fix it or leave it empty.')
  const photo = input.photo || null
  if (photo && (typeof photo !== 'string' || photo.length > 4e5 || !/^data:image\/jpeg;base64,[A-Za-z0-9+/]+=*$/.test(photo))) throw fail(400, 'That photo won’t work. Try another one.')
  const { rows } = await db.query('update tickets t set note = $2, name = $3, phone = $4, email = $5, photo = $6 from reports r where t.code = $1 and r.id = t.report_id and r.status < 3 returning t.code', [clean(input.code), ...v, photo])
  if (!rows.length) { await count(db, who, 'miss'); throw fail(404, 'That report can’t be changed any more.') }
  return { ok: true }
}

const open = async db => (await db.query('select stop, platform, issue, answer, riders, status from reports where status < 3 and issue <> 4 order by id')).rows

const staff = require('./_staff')({ fail, guard, count, random, whole }), riders = require('./_riders')({ fail, guard, count, clean, ticketText })
const ACTIONS = { go: ['GET', go], ticket: ['POST', ticket], report: ['POST', report], undo: ['POST', undo], add: ['POST', add], open: ['GET', open], ...staff.actions, ...riders.actions }

async function run(db, method, action, input, { ip, near, token, rider }, secret) {
  const a = Object.hasOwn(ACTIONS, action) && ACTIONS[action]
  if (!a) return [404, { error: 'Not found.' }]
  if (a[0] !== method) return [405, { error: 'Wrong method.' }]
  try {
    const c = { who: createHmac('sha256', secret).update(ip).digest('base64url').slice(0, 22), near: near ? near.slice(0, 40) : null, token, rider }
    if (a[2] === 'rider') {
      c.me = await riders.session(db, rider)
      if (!c.me) throw fail(401, 'Sign in again.')
    } else if (a[2]) {
      c.me = await staff.session(db, token)
      if (!c.me) throw fail(401, 'Sign in again.')
      if (c.me.must_change && action !== 'password') throw fail(403, 'Choose your own password first.')
      if (c.me.role < a[2]) throw fail(403, 'Only the admin can do that.')
    }
    return [200, await a[1](db, c, input && typeof input === 'object' ? input : {}), c.cookie]
  } catch (e) {
    if (e.status) return [e.status, { error: e.message }]
    console.error(action, e.code || e.message)
    return [500, { error: 'Something went wrong. Try again.' }]
  }
}
module.exports = { run, random }
