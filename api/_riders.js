// Optional rider accounts. Emails are not proven (we can't send mail), so a report sent without signing in
// only shows its date until the rider gives its report code. "I feel unsafe" (4) never touches an account.
const { randomBytes } = require('crypto')
const { hash, matches, sha, NOBODY, HOURS } = require('./_staff')
const cookie = (t, age) => `rider=${t}; Path=/api; HttpOnly; Secure; SameSite=Strict; Max-Age=${age}`
const REF = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/

module.exports = ({ SHARED, fail, guard, count, clean, ticketText, text, mail, named, phoned, log, place, rate, prefs }) => {
  const session = async (db, token) => token && (await db.query('select id::int, email, name, phone, must_change, prefs, (select count(*)::int from rider_sessions x where x.rider = riders.id and expires_at > now()) devices from rider_sessions join riders on riders.id = rider where token = $1 and expires_at > now() and active', [sha(token)])).rows[0]
  const known = r => ({ role: 0, email: r.email, name: r.name, phone: r.phone, must: r.must_change, prefs: r.prefs, devices: r.devices })

  async function start(db, c, r, what) {
    const token = randomBytes(32).toString('base64url')
    await db.query(`insert into rider_sessions (token, rider, expires_at) values ($1, $2, now() + interval '${HOURS} hours')`, [sha(token), r.id])
    await db.query('delete from rider_sessions where expires_at < now()')
    await log(db, c, 'in', what, { rider: r.id })
    c.cookie = cookie(token, HOURS * 3600)
    return { me: known(await session(db, token)) }
  }

  const secret = v => {
    if (typeof v !== 'string' || !v || v.length > 200) throw fail(400, 'Enter your password.')
    return v
  }

  async function join(db, c, input) {
    const email = mail(input.email), pass = secret(input.pass), name = named(input.name)
    if (pass.length < 10) throw fail(400, 'Use at least 10 characters.')
    await guard(db, c.who, 'join')
    await count(db, c.who, 'join')
    const r = (await db.query('insert into riders (email, name, pass, prefs) values ($1, $2, $3, $4) on conflict do nothing returning id::int', [email, name, await hash(pass), JSON.stringify(prefs(input.prefs))])).rows[0]
    if (!r) throw fail(409, 'That email already has an account. Sign in instead.')
    return start(db, c, r, 'Created an account')
  }

  async function enter(db, c, input) {
    const email = mail(input.email), pass = secret(input.pass), by = 'mail ' + sha(email)
    await guard(db, c.who, 'login')
    await guard(db, by, 'name')
    const r = (await db.query('select id::int, pass, active from riders where email = $1', [email])).rows[0]
    if (!await matches(pass, r ? r.pass : NOBODY) || !r) {
      await count(db, c.who, 'login')
      await count(db, by, 'name')
      await log(db, c, 'in', 'Wrong password', r ? { rider: r.id } : { name: 'Unknown account' })
      throw fail(401, 'That email and password don’t match.')
    }
    if (!r.active) {
      await log(db, c, 'in', 'Tried to sign in, account is off', { rider: r.id })
      throw fail(403, 'This account is turned off. Ask the site’s admin.')
    }
    return start(db, c, r, 'Signed in')
  }

  async function leave(db, c) {
    const me = await session(db, c.rider)
    if (me) {
      await db.query('delete from rider_sessions where token = $1', [sha(c.rider)])
      await log(db, c, 'in', 'Signed out', { rider: me.id })
    }
    c.cookie = cookie('', 0)
    return { ok: true }
  }

  async function leaveall(db, c) {
    await db.query('delete from rider_sessions where rider = $1', [c.me.id])
    await log(db, c, 'in', 'Signed out of all devices', { rider: c.me.id })
    c.cookie = cookie('', 0)
    return { ok: true }
  }

  async function save(db, c, input) {
    await db.query('update riders set prefs = prefs || $2::jsonb where id = $1', [c.me.id, JSON.stringify(prefs(input))])
    return { ok: true }
  }

  async function mine(db, { me }) {
    const { rows } = await db.query(`select t.code, r.stop, r.platform, r.issue, r.answer, riders, status, t.created_at, seen_at, crew_at, fixed_at, l.code share,
      coalesce(t.note, t.name, t.phone, t.email, t.photo) is not null added
      from tickets t join reports r on r.id = t.report_id left join links l on (l.stop, l.platform, l.issue) = (r.stop, r.platform, r.issue)
      where t.rider = $1 and r.issue <> 4 order by t.created_at desc limit 100`, [me.id])
    const claims = (await db.query('select t.ref, t.created_at from tickets t join reports r on r.id = t.report_id where lower(t.email) = $1 and t.rider is null and t.refused is distinct from $2 and r.issue <> 4 order by t.created_at desc limit 20', [me.email, me.id])).rows
    const follows = (await db.query(`select s.*, f.code from follows f join lateral (${SHARED} where r.id = f.report_id) s on true where f.rider = $1 order by f.created_at desc limit 100`, [me.id])).rows
    return { me: known(me), reports: rows.map(r => ({ ...rate(r), code: ticketText(r.code) })), claims, follows: follows.map(rate) }
  }

  async function claim(db, c, { ref, yes, code }) {
    const { me } = c
    if (typeof ref !== 'string' || !REF.test(ref) || typeof yes !== 'boolean') throw fail(400, 'No such report.')
    await guard(db, c, 'miss')
    const theirs = 'ref = $2 and lower(email) = $3 and rider is null and (select issue from reports where id = report_id) <> 4 returning code, (select stop from reports where id = report_id) stop, (select issue from reports where id = report_id) issue'
    const { rows } = yes
      ? await db.query(`update tickets set rider = $1 where code = $4 and ${theirs}`, [me.id, ref, me.email, clean(code)])
      : await db.query(`update tickets set refused = $1 where ${theirs}`, [me.id, ref, me.email])
    if (!rows.length) { await count(db, c, 'miss'); throw fail(400, yes ? 'That isn’t the code for this report.' : 'No such report.') }
    await log(db, c, 'rep', `${yes ? 'Said it’s theirs' : 'Said it’s not theirs'}: ${place(rows[0])}`, { rider: me.id, city: +rows[0].stop[0], code: rows[0].code })
    return { ok: true }
  }

  async function profile(db, { me }, input) {
    const name = named(input.name), phone = phoned(input.phone)
    await db.query('update riders set name = $2, phone = $3 where id = $1', [me.id, name, phone])
    return { me: known({ ...me, name, phone }) }
  }

  async function newpass(db, c, { old, fresh }) {
    await guard(db, c.who, 'login')
    if (typeof old !== 'string' || typeof fresh !== 'string' || fresh.length < 10 || fresh.length > 200) throw fail(400, 'Use at least 10 characters.')
    if (old === fresh) throw fail(400, 'Pick a new password, not the same one.')
    const { pass } = (await db.query('select pass from riders where id = $1', [c.me.id])).rows[0]
    if (!await matches(old, pass)) { await count(db, c.who, 'login'); throw fail(400, 'That isn’t your current password.') }
    await db.query('update riders set pass = $2, must_change = false where id = $1', [c.me.id, await hash(fresh)])
    await db.query('delete from rider_sessions where rider = $1 and token <> $2', [c.me.id, sha(c.rider)])
    await log(db, c, 'adm', 'Changed their password', { rider: c.me.id })
    return { ok: true }
  }

  async function forget(db, c) {
    await log(db, c, 'in', 'Deleted their account', { rider: c.me.id })
    await db.query('update tickets set name = null, phone = null, email = null where rider = $1', [c.me.id])
    await db.query('delete from riders where id = $1', [c.me.id])
    c.cookie = cookie('', 0)
    return { ok: true }
  }

  return { session, known, actions: {
    join: ['POST', join], enter: ['POST', enter], leave: ['POST', leave],
    mine: ['GET', mine, 'rider'], claim: ['POST', claim, 'rider'], profile: ['POST', profile, 'rider'],
    newpass: ['POST', newpass, 'rider'], leaveall: ['POST', leaveall, 'rider'], myprefs: ['POST', save, 'rider'], forget: ['POST', forget, 'rider']
  } }
}
