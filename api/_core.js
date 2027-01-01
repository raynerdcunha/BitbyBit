const { randomInt, randomBytes, createHmac } = require('crypto')
const ABC = '23456789abcdefghjkmnpqrstvwxyz'
const random = () => Array.from({ length: 8 }, () => ABC[randomInt(30)]).join('')
const ticketText = c => (c.slice(0, 4) + '-' + c.slice(4)).toUpperCase()
const clean = c => String(c ?? '').toLowerCase().replace(/[^a-z0-9]/g, '')
const whole = (v, max) => Number.isInteger(v) && v >= 0 && v <= max
const fail = (status, error) => Object.assign(new Error(error), { status })

const text = v => typeof v === 'string' ? v.trim() : ''
const mail = v => {
  const email = text(v).toLowerCase()
  if (email.length > 60 || !/^\S+@\S+\.\S+$/.test(email)) throw fail(400, 'That isn’t a full email.')
  return email
}
const named = v => {
  const name = text(v)
  if (!name || name.length > 30) throw fail(400, 'Enter a name, up to 30 letters.')
  return name
}
const phoned = v => {
  const phone = text(v)
  if (phone && (phone.length > 20 || phone.replace(/\D/g, '').length < 10)) throw fail(400, 'Use 10 digits, or leave it empty.')
  return phone || null
}
// Colour, step-free, Easy view and night. Anything else is dropped.
const prefs = v => Object.fromEntries(Object.entries(v && typeof v === 'object' ? v : {}).filter(([k, x]) => k === 'th' ? whole(x, 3) : ['sf', 'ez', 'nt'].includes(k) && typeof x === 'boolean'))

const ISSUES = ['Ice or snow', 'Blocked path', 'Broken elevator', 'Lights out', 'I feel unsafe', 'Ticket machine', 'Vandalism']
const place = r => `${ISSUES[r.issue]} at ${r.stop.slice(1)}`
// The priority: how bad it is for the rider, plus how many riders said so.
const rate = r => {
  const bad = [16, 28, 55][r.answer], many = Math.min(34, 6 + 4 * (r.riders - 1))
  return { ...r, bad, many, score: bad + many, hot: bad + many >= 69 }
}
// kind is in (sign-ins), rep (reports) or adm (changes). Never pass an address, a password or typed text.
const log = (db, c, kind, what, { name = '', rider = null, city = null, code = null }) =>
  db.query('insert into log (kind, name, what, who, near, city, code, rider) values ($1, $2, $3, $4, $5, $6, $7, $8)', [kind, name, what, c.who, c.near, city, code, rider])
// "I feel unsafe" is logged without a name, an account or a code.
const noted = (db, c, what, r) => log(db, c, 'rep', `${what}: ${place(r)}`, { city: +r.stop[0], ...(r.issue === 4 ? { name: 'Rider' } : { code: r.code, rider: r.rider, name: r.rider ? '' : 'Rider without an account' }) })

const LIMITS = { report: 10, unsafe: 30, miss: 20, add: 20, follow: 30, login: 10, name: 30, join: 5 }
// by is a name, a network, or a whole request. A request counts per device, and its network gets ten times as much: a shared Wi-Fi keeps working and spam still stops.
const keys = by => typeof by === 'string' ? [by, null] : [by.dev, by.who]
const count = (db, by, what) => db.query('insert into hits (who, what) select k, $2 from unnest($1::text[]) k', [keys(by).filter(Boolean), what])
const guard = async (db, by, what) => {
  const { one, net } = (await db.query("select (count(*) filter (where who = $1))::int one, (count(*) filter (where who = $2))::int net from hits where who in ($1, $2) and what = $3 and at > now() - interval '10 minutes'", [...keys(by), what])).rows[0]
  if (one >= LIMITS[what] || net >= 10 * LIMITS[what]) throw fail(429, 'Too many tries. Wait ten minutes.')
}

// What anyone with a share link may see of a report: its progress, never who sent it or their code.
const SHARED = 'select r.stop, r.platform, r.issue, r.answer, r.riders, r.status, r.created_at, r.seen_at, r.crew_at, r.fixed_at, l.code share from reports r join links l on (l.stop, l.platform, l.issue) = (r.stop, r.platform, r.issue) and r.issue <> 4'

// Looks before counting tries, so wrong codes from a shared network never block a good poster.
async function go(db, by, { code }) {
  const c = clean(code), r = c.length === 8 && (await db.query('select stop, platform, issue from links where code = $1', [c])).rows[0]
  if (!r) { await guard(db, by, 'miss'); await count(db, by, 'miss'); throw fail(404, 'No stop has that code.') }
  const now = r.issue !== null && (await db.query(`${SHARED} where l.code = $1 and (r.status < 3 or r.fixed_at > now() - interval '2 days') order by r.id desc limit 1`, [c])).rows[0]
  return now ? { ...r, now: rate(now) } : r
}

async function follow(db, c, { code }) {
  await guard(db, c, 'follow')
  await count(db, c, 'follow')
  const me = await riders.session(db, c.rider)
  const f = (await db.query(`insert into follows (code, report_id, rider) select $1, r.id, $3::bigint from reports r join links l on (l.stop, l.platform, l.issue) = (r.stop, r.platform, r.issue)
    where l.code = $2 and r.issue <> 4 and r.status < 3 on conflict (report_id, rider) where rider is not null do update set rider = excluded.rider returning code`, [random(), clean(code), me ? me.id : null])).rows[0]
  if (!f) throw fail(404, 'That problem isn’t open any more.')
  return { follow: f.code, linked: !!me }
}
async function followed(db, by, { code }) {
  await guard(db, by, 'miss')
  const r = (await db.query(`${SHARED} join follows f on f.report_id = r.id where f.code = $1`, [clean(code)])).rows[0]
  if (!r) { await count(db, by, 'miss'); throw fail(404, 'You don’t follow that any more.') }
  return rate(r)
}
async function unfollow(db, by, { code }) {
  await guard(db, by, 'miss')
  if (!(await db.query('delete from follows where code = $1 returning 1', [clean(code)])).rows.length) await count(db, by, 'miss')
  return { ok: true }
}

async function ticket(db, by, { code }) {
  await guard(db, by, 'miss')
  const c = clean(code), r = c.length === 8 && (await db.query('select r.stop, r.platform, r.issue, r.answer, riders, status, t.created_at, seen_at, crew_at, fixed_at, l.code share, coalesce(t.note, t.name, t.phone, t.email, t.photo) is not null added, t.ref from tickets t join reports r on r.id = t.report_id left join links l on (l.stop, l.platform, l.issue) = (r.stop, r.platform, r.issue) where t.code = $1', [c])).rows[0]
  if (!r) { await count(db, by, 'miss'); throw fail(404, 'No report has that code.') }
  return rate(r)
}

async function report(db, c, { stop, platform = 0, issue, answer }) {
  if (typeof stop !== 'string' || stop.length > 80 || !whole(platform, 1) || !whole(issue, 6) || !whole(answer, 2)) throw fail(400, 'That report is not complete.')
  const { who, near, rider } = c, unsafe = issue === 4, what = unsafe ? 'unsafe' : 'report'
  await guard(db, c, what)
  if (!unsafe && (await db.query('select 1 from blocks where who = $1', [who])).rows.length) throw fail(403, 'Reports from this network are paused. You can still send “I feel unsafe”.')
  const link = (await db.query(unsafe
    ? 'select null code from links where stop = $1 and platform = $2 limit 1'
    : 'select code from links where stop = $1 and platform = $2 and issue = $3', unsafe ? [stop, platform] : [stop, platform, issue])).rows[0]
  if (!link) throw fail(400, 'That stop or problem does not exist.')
  await count(db, c, what)
  const code = random(), me = !unsafe && await riders.session(db, rider)
  const r = (await db.query(`with r as (
      insert into reports (stop, platform, issue, answer) values ($1, $2, $3, $4)
      on conflict (stop, platform, issue) where status < 3 and issue <> 4
      do update set riders = reports.riders + 1, answer = greatest(reports.answer, excluded.answer)
      returning id, riders, status, answer
    ), t as (insert into tickets (code, report_id, answer, who, near, rider) select $5, id, $4, $6, $7, $8::bigint from r)
    select riders, status, answer from r`, [stop, platform, issue, answer, code, who, near, me ? me.id : null])).rows[0]
  await noted(db, c, r.riders === 1 ? 'New report' : 'Joined a report', { stop, issue, code, rider: me ? me.id : null })
  return { ...rate({ answer: r.answer, riders: r.riders, status: r.status }), ticket: ticketText(code), share: link.code, linked: !!me }
}

// Takes one rider's report back. Once staff have opened it, the last rider can't make it disappear.
async function undo(db, c, { code }) {
  await guard(db, c, 'miss')
  const { rows } = await db.query(`with t as (
      delete from tickets t using reports r where t.code = $1 and r.id = t.report_id and (r.status = 0 or r.riders > 1) and r.status < 3 returning r.id, r.stop, r.issue, t.code, t.rider
    ), gone as (
      delete from reports where id in (select id from t) and riders = 1
    ), less as (
      update reports r set riders = riders - 1, answer = coalesce((select max(answer) from tickets where report_id = r.id and code <> $1), answer)
      where id in (select id from t) and riders > 1
    ) select * from t`, [clean(code)])
  if (!rows.length) { await count(db, c, 'miss'); throw fail(404, 'That report can’t be undone any more.') }
  await noted(db, c, 'Took back a report', rows[0])
  return { ok: true }
}

// A rider's note, photo and contact details. Only signed-in staff can read them back.
async function add(db, c, input) {
  await guard(db, c, 'add')
  await count(db, c, 'add')
  const v = [['note', 160], ['name', 40], ['phone', 20], ['email', 60]].map(([k, max]) => {
    const x = typeof input[k] === 'string' ? input[k].trim() : ''
    if (x.length > max) throw fail(400, 'That is too long.')
    return x || null
  })
  if (v[3] && !/^\S+@\S+\.\S+$/.test(v[3])) throw fail(400, 'That isn’t a full email. Fix it or leave it empty.')
  const photo = input.photo || null
  if (photo && (typeof photo !== 'string' || photo.length > 4e5 || !/^data:image\/jpeg;base64,[A-Za-z0-9+/]+=*$/.test(photo))) throw fail(400, 'That photo won’t work. Try another one.')
  const { rows } = await db.query('update tickets t set note = $2, name = $3, phone = $4, email = $5, photo = $6 from reports r where t.code = $1 and r.id = t.report_id and r.status < 3 returning t.code, t.rider, r.stop, r.issue', [clean(input.code), ...v, photo])
  if (!rows.length) { await count(db, c, 'miss'); throw fail(404, 'That report can’t be changed any more.') }
  await noted(db, c, 'Added details', rows[0])
  return { ok: true }
}

const open = async db => (await db.query(SHARED + ' where r.status < 3 order by r.id')).rows.map(rate)

const kit = { SHARED, fail, guard, count, random, whole, clean, ticketText, text, mail, named, phoned, prefs, place, rate, log }
const staff = require('./_staff')(kit), riders = require('./_riders')(kit)
// Who is signed in on this device, from the cookies alone.
async function me(db, c) {
  const { token, rider } = c
  if (!c.device) c.cookie = `device=${randomBytes(16).toString('base64url')}; Path=/api; HttpOnly; Secure; SameSite=Strict`
  const s = await staff.session(db, token), r = !s && await riders.session(db, rider)
  return { me: s ? staff.known(s) : r ? riders.known(r) : null }
}
const ACTIONS = { go: ['GET', go], ticket: ['POST', ticket], report: ['POST', report], undo: ['POST', undo], add: ['POST', add], follow: ['POST', follow], followed: ['POST', followed], unfollow: ['POST', unfollow], open: ['GET', open], me: ['GET', me], ...staff.actions, ...require('./_admin')(kit), ...riders.actions }

async function run(db, method, action, input, { ip, near, token, rider, device }, secret) {
  const a = Object.hasOwn(ACTIONS, action) && ACTIONS[action]
  if (!a) return [404, { error: 'Not found.' }]
  if (a[0] !== method) return [405, { error: 'Wrong method.' }]
  try {
    const scramble = v => createHmac('sha256', secret).update(v).digest('base64url').slice(0, 22)
    const c = { who: scramble(ip), dev: scramble(ip + ' ' + (device || '')), near: near ? near.slice(0, 40) : null, token, rider, device }
    if (a[2] === 'rider') {
      c.me = await riders.session(db, rider)
      if (!c.me) throw fail(401, 'Sign in again.')
      if (c.me.must_change && !['newpass', 'leaveall'].includes(action)) throw fail(403, 'Choose your own password first.')
    } else if (a[2]) {
      c.me = await staff.session(db, token)
      if (!c.me) throw fail(401, 'Sign in again.')
      if (c.me.must_change && !['password', 'everywhere'].includes(action)) throw fail(403, 'Choose your own password first.')
      if (c.me.role < a[2]) throw fail(403, 'Only the admin can do that.')
    }
    return [200, await a[1](db, c, input && typeof input === 'object' ? input : {}), c.cookie]
  } catch (e) {
    if (e.status) return [e.status, { error: e.message }]
    console.error(action, e.code || e.message)
    return [500, { error: 'Something went wrong. Try again.' }]
  }
}
module.exports = { run, random, names: Object.keys(ACTIONS) }
