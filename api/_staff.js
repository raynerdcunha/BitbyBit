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
const HOURS = 12, cookie = (t, age) => `staff=${t}; Path=/api; HttpOnly; Secure; SameSite=Strict; Max-Age=${age}`
const STATUS = ['new', 'seen', 'on the way', 'fixed'], CITY = ['Edmonton', 'Calgary']
const ISSUES = ['Ice or snow', 'Blocked path', 'Broken elevator', 'Lights out', 'I feel unsafe', 'Ticket machine', 'Vandalism']

module.exports = ({ fail, guard, count, random, whole }) => {
  const text = v => typeof v === 'string' ? v.trim() : ''
  const log = (db, c, kind, name, what) => db.query('insert into log (kind, name, what, who, near) values ($1, $2, $3, $4, $5)', [kind, name, what, c.who, c.near])
  const newPass = () => random() + '-' + random()

  const session = async (db, token) => token && (await db.query('select username, name, role, city, must_change from sessions join staff using (username) where token = $1 and expires_at > now() and active', [sha(token)])).rows[0]

  async function login(db, c, { user, pass }) {
    user = text(user).toLowerCase().slice(0, 30)
    if (!user || typeof pass !== 'string' || !pass || pass.length > 200) throw fail(400, 'Enter your username and password.')
    await guard(db, c.who, 'login')
    await guard(db, 'name ' + user, 'name')
    const s = (await db.query('select * from staff where username = $1', [user])).rows[0]
    if (!await matches(pass, s ? s.pass : NOBODY) || !s) {
      await count(db, c.who, 'login')
      await count(db, 'name ' + user, 'name')
      await log(db, c, 'in', s ? s.name : 'Unknown username', 'Wrong username or password')
      throw fail(401, 'That username and password don’t match.')
    }
    if (!s.active) {
      await log(db, c, 'in', s.name, 'Tried to sign in, account is off')
      throw fail(403, 'This account is turned off. Ask your admin.')
    }
    const token = randomBytes(32).toString('base64url')
    await db.query(`insert into sessions (token, username, expires_at) values ($1, $2, now() + interval '${HOURS} hours')`, [sha(token), user])
    await log(db, c, 'in', s.name, 'Signed in')
    await tidy(db)
    c.cookie = cookie(token, HOURS * 3600)
    return { me: { user, name: s.name, role: s.role, city: s.city, must: s.must_change } }
  }

  async function logout(db, c) {
    if (c.token) await db.query('delete from sessions where token = $1', [sha(c.token)])
    c.cookie = cookie('', 0)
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
    await log(db, c, 'adm', c.me.name, 'Changed their password')
    return { ok: true }
  }

  const mine = c => c.me.role === 2 ? null : String(c.me.city)
  const FIELDS = 'id::int, stop, platform, issue, answer, riders, status, created_at, seen_at, crew_at, fixed_at'
  const reports = async (db, c) => (await db.query(`select ${FIELDS} from reports where (status < 3 or fixed_at > now() - interval '1 day') and ($1::text is null or left(stop, 1) = $1) order by id`, [mine(c)])).rows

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
    await log(db, c, 'adm', c.me.name, `${ISSUES[r.issue]} at ${r.stop.slice(1)} marked ${STATUS[to]}`)
    return r
  }

  async function details(db, c, { id }) {
    if (!/^\d{1,9}$/.test(id)) throw fail(400, 'No such report.')
    return (await db.query(`select note, t.name, phone, email, photo${c.me.role === 2 ? ', who, near' : ''} from tickets t join reports r on r.id = t.report_id
      where r.id = $1 and ($2::text is null or left(stop, 1) = $2) order by t.created_at limit 30`, [id, mine(c)])).rows
  }

  const stops = async (db, c) => Object.fromEntries((await db.query('select stop, code from links where issue is null and ($1::text is null or left(stop, 1) = $1)', [mine(c)])).rows.map(r => [r.stop, r.code]))

  async function office(db) {
    const all = async q => (await db.query(q)).rows
    return {
      people: await all('select username, name, role, city, active from staff order by role desc, name'),
      log: await all('select kind, name, what, who, near, at from log order by id desc limit 200'),
      sent: await all('select r.stop, r.issue, t.who, t.near, t.created_at as at from tickets t join reports r on r.id = t.report_id where t.who is not null order by t.created_at desc limit 200'),
      blocks: (await all('select who from blocks order by at desc')).map(b => b.who)
    }
  }

  async function person(db, c, { op, user, name, city, active }) {
    user = text(user).toLowerCase()
    if (!/^[a-z0-9._-]{3,30}$/.test(user)) throw fail(400, 'Use 3 to 30 letters or numbers for the username.')
    if (op === 'add') {
      name = text(name)
      if (!name || name.length > 30 || !whole(city, 1)) throw fail(400, 'Enter a name and pick a city.')
      const pass = newPass()
      const { rows } = await db.query('insert into staff (username, name, role, city, pass) values ($1, $2, 1, $3, $4) on conflict do nothing returning username', [user, name, city, await hash(pass)])
      if (!rows.length) throw fail(409, 'Someone already has that username.')
      await log(db, c, 'adm', c.me.name, `Added ${name}, ${CITY[city]} inspector`)
      return { user, pass }
    }
    const s = (await db.query('select name from staff where username = $1 and role = 1', [user])).rows[0]
    if (!s) throw fail(404, 'No inspector has that username.')
    if (op === 'city' && whole(city, 1)) {
      await db.query('update staff set city = $2 where username = $1', [user, city])
      await log(db, c, 'adm', c.me.name, `Moved ${s.name} to ${CITY[city]}`)
    } else if (op === 'active' && typeof active === 'boolean') {
      await db.query('update staff set active = $2 where username = $1', [user, active])
      if (!active) await db.query('delete from sessions where username = $1', [user])
      await log(db, c, 'adm', c.me.name, `Turned ${active ? 'on' : 'off'} ${s.name}’s account`)
    } else if (op === 'reset') {
      const pass = newPass()
      await db.query('update staff set pass = $2, must_change = true where username = $1', [user, await hash(pass)])
      await db.query('delete from sessions where username = $1', [user])
      await log(db, c, 'adm', c.me.name, `Gave ${s.name} a new password`)
      return { user, pass }
    } else throw fail(400, 'That change is not possible.')
    return { ok: true }
  }

  async function block(db, c, { who, on }) {
    if (!/^[\w-]{22}$/.test(who) || typeof on !== 'boolean') throw fail(400, 'That network can’t be blocked.')
    await db.query(on ? 'insert into blocks (who) values ($1) on conflict do nothing' : 'delete from blocks where who = $1', [who])
    await log(db, c, 'adm', c.me.name, `${on ? 'Blocked' : 'Unblocked'} a network`)
    return { ok: true }
  }

  return { session, actions: {
    login: ['POST', login], logout: ['POST', logout], password: ['POST', password, 1],
    reports: ['GET', reports, 1], move: ['POST', move, 1], details: ['GET', details, 1], stops: ['GET', stops, 1],
    office: ['GET', office, 2], person: ['POST', person, 2], block: ['POST', block, 2]
  } }
}

// Old counters and sign-ins go after a day, contact details and photos 30 days after the fix.
const tidy = async db => {
  await db.query("delete from hits where at < now() - interval '1 day'")
  await db.query('delete from sessions where expires_at < now()')
  await db.query("update tickets t set note = null, name = null, phone = null, email = null, photo = null from reports r where r.id = t.report_id and r.fixed_at < now() - interval '30 days' and coalesce(t.note, t.name, t.phone, t.email, t.photo) is not null")
}
Object.assign(module.exports, { hash, tidy, matches, sha, NOBODY })
