// Everything that needs a staff sign-in. Role 1 is an inspector for one city, role 2 is the admin.
const { scrypt, timingSafeEqual, randomBytes, createHash } = require('crypto')
const kdf = require('util').promisify(scrypt)
const hash = async (pass, salt = randomBytes(16)) => salt.toString('hex') + ':' + (await kdf(pass, salt, 32)).toString('hex')
const matches = async (pass, stored) => {
  const [salt, key] = stored.split(':').map(x => Buffer.from(x, 'hex'))
  return timingSafeEqual(await kdf(pass, salt, 32), key)
}
const sha = t => createHash('sha256').update(t).digest('hex')
const NOBODY = '00'.repeat(16) + ':' + '00'.repeat(32)
// How long a sign-in lasts, for staff and riders, counted from when they signed in.
const HOURS = 48, cookie = (t, age) => `staff=${t}; Path=/api; HttpOnly; Secure; SameSite=Strict; Max-Age=${age}`
const STATUS = ['new', 'seen', 'on the way', 'fixed']

module.exports = ({ fail, guard, count, whole, text, log, place, rate, prefs }) => {
  const session = async (db, token) => token && (await db.query('select username, name, role, city, must_change, prefs, (select count(*)::int from sessions x where x.username = staff.username and expires_at > now()) devices from sessions join staff using (username) where token = $1 and expires_at > now() and active', [sha(token)])).rows[0]
  const known = s => ({ user: s.username, name: s.name, role: s.role, city: s.city, must: s.must_change, prefs: s.prefs, devices: s.devices })
  const own = c => ({ name: c.me.name, city: c.me.city })

  async function login(db, c, { user, pass }) {
    user = text(user).toLowerCase().slice(0, 30)
    if (!user || typeof pass !== 'string' || !pass || pass.length > 200) throw fail(400, 'Enter your username and password.')
    await guard(db, c.who, 'login')
    await guard(db, 'name ' + user, 'name')
    const s = (await db.query('select * from staff where username = $1', [user])).rows[0]
    if (!await matches(pass, s ? s.pass : NOBODY) || !s) {
      await count(db, c.who, 'login')
      await count(db, 'name ' + user, 'name')
      await log(db, c, 'in', 'Wrong password', s ? { name: s.name, city: s.city } : { name: 'Unknown account' })
      throw fail(401, 'That username and password don’t match.')
    }
    if (!s.active) {
      await log(db, c, 'in', 'Tried to sign in, account is off', { name: s.name, city: s.city })
      throw fail(403, 'This account is turned off. Ask your admin.')
    }
    const token = randomBytes(32).toString('base64url')
    await db.query(`insert into sessions (token, username, expires_at) values ($1, $2, now() + interval '${HOURS} hours')`, [sha(token), user])
    await log(db, c, 'in', 'Signed in', { name: s.name, city: s.city })
    await tidy(db)
    c.cookie = cookie(token, HOURS * 3600)
    return { me: known(await session(db, token)) }
  }

  async function logout(db, c) {
    c.me = await session(db, c.token)
    if (c.me) {
      await db.query('delete from sessions where token = $1', [sha(c.token)])
      await log(db, c, 'in', 'Signed out', own(c))
    }
    c.cookie = cookie('', 0)
    return { ok: true }
  }

  async function everywhere(db, c) {
    await db.query('delete from sessions where username = $1', [c.me.username])
    await log(db, c, 'in', 'Signed out of all devices', own(c))
    c.cookie = cookie('', 0)
    return { ok: true }
  }

  async function save(db, c, input) {
    await db.query('update staff set prefs = prefs || $2::jsonb where username = $1', [c.me.username, JSON.stringify(prefs(input))])
    return { ok: true }
  }

  async function password(db, c, { old, fresh }) {
    await guard(db, c.who, 'login')
    if (typeof old !== 'string' || typeof fresh !== 'string' || fresh.length < 10 || fresh.length > 200) throw fail(400, 'Use at least 10 characters.')
    if (old === fresh) throw fail(400, 'Pick a new password, not the same one.')
    const s = (await db.query('select pass from staff where username = $1', [c.me.username])).rows[0]
    if (!await matches(old, s.pass)) { await count(db, c.who, 'login'); throw fail(400, 'That isn’t your current password.') }
    await db.query('update staff set pass = $2, must_change = false where username = $1', [c.me.username, await hash(fresh)])
    await db.query('delete from sessions where username = $1 and token <> $2', [c.me.username, sha(c.token)])
    await log(db, c, 'adm', 'Changed their password', own(c))
    return { ok: true }
  }

  const mine = c => c.me.role === 2 ? null : String(c.me.city)
  const FIELDS = 'id::int, stop, platform, issue, answer, riders, status, created_at, seen_at, crew_at, fixed_at'
  // "I feel unsafe" first, then the highest priority. The page shows them in this order.
  const reports = async (db, c) => {
    const { rows } = await db.query(`select ${FIELDS} from reports where (status < 3 or fixed_at > now() - interval '1 day') and ($1::text is null or left(stop, 1) = $1) order by id`, [mine(c)])
    return { me: known(c.me), reports: rows.map(rate).sort((a, b) => (b.issue === 4) - (a.issue === 4) || b.score - a.score || a.id - b.id) }
  }

  async function move(db, c, { id, from, to }) {
    if (!whole(id, 2 ** 31 - 1) || !whole(from, 3) || !whole(to, 3) || Math.abs(from - to) !== 1) throw fail(400, 'That change is not possible.')
    let r
    try {
      r = (await db.query(`update reports set status = $3::smallint,
        seen_at = case when $3 >= 1 then coalesce(seen_at, now()) end,
        crew_at = case when $3 >= 2 then coalesce(crew_at, now()) end,
        fixed_at = case when $3 = 3 then now() end
        where id = $1 and status = $2 and ($4::text is null or left(stop, 1) = $4) returning ${FIELDS}`, [id, from, to, mine(c)])).rows[0]
    } catch (e) {
      if (e.code === '23505') throw fail(409, 'Someone has reported this again, so there is a newer report.')
      throw e
    }
    if (!r) throw fail(409, 'Someone else just changed this report.')
    await log(db, c, 'adm', `${place(r)} marked ${STATUS[to]}`, { name: c.me.name, city: +r.stop[0] })
    return rate(r)
  }

  async function details(db, c, { id }) {
    if (!/^\d{1,9}$/.test(id)) throw fail(400, 'No such report.')
    return (await db.query(`select note, t.name, phone, email, photo${c.me.role === 2 ? ', who, near' : ''} from tickets t join reports r on r.id = t.report_id
      where r.id = $1 and ($2::text is null or left(stop, 1) = $2) order by t.created_at limit 30`, [id, mine(c)])).rows
  }

  const stops = async (db, c) => Object.fromEntries((await db.query('select stop, code from links where issue is null and ($1::text is null or left(stop, 1) = $1)', [mine(c)])).rows.map(r => [r.stop, r.code]))

  return { session, known, actions: {
    login: ['POST', login], logout: ['POST', logout], password: ['POST', password, 1], everywhere: ['POST', everywhere, 1], prefs: ['POST', save, 1],
    reports: ['GET', reports, 1], move: ['POST', move, 1], details: ['GET', details, 1], stops: ['GET', stops, 1]
  } }
}

// Old counters and sign-ins go after a day, contact details and photos 30 days after the fix.
const tidy = async db => {
  await db.query("delete from hits where at < now() - interval '1 day'")
  await db.query('delete from sessions where expires_at < now()')
  await db.query("update tickets t set note = null, name = null, phone = null, email = null, photo = null from reports r where r.id = t.report_id and r.fixed_at < now() - interval '30 days' and coalesce(t.note, t.name, t.phone, t.email, t.photo) is not null")
}
Object.assign(module.exports, { hash, tidy, matches, sha, NOBODY, HOURS })
