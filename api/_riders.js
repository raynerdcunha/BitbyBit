// Optional rider accounts. Emails are not proven (we can't send mail), so a report sent without signing in
// only shows its date until the rider gives its report code. "I feel unsafe" (4) never touches an account.
const { randomBytes } = require('crypto')
const { hash, matches, sha, NOBODY } = require('./_staff')
const DAYS = 30, cookie = (t, age) => `rider=${t}; Path=/api; HttpOnly; Secure; SameSite=Strict; Max-Age=${age}`
const REF = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/
const text = v => typeof v === 'string' ? v.trim() : ''

module.exports = ({ fail, guard, count, clean, ticketText }) => {
  const session = async (db, token) => token && (await db.query('select id::int, email, name, phone from rider_sessions join riders on riders.id = rider where token = $1 and expires_at > now()', [sha(token)])).rows[0]
  const known = ({ email, name, phone }) => ({ me: { email, name, phone } })

  async function start(db, c, r) {
    const token = randomBytes(32).toString('base64url')
    await db.query(`insert into rider_sessions (token, rider, expires_at) values ($1, $2, now() + interval '${DAYS} days')`, [sha(token), r.id])
    await db.query('delete from rider_sessions where expires_at < now()')
    c.cookie = cookie(token, DAYS * 86400)
    return known(r)
  }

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
  const secret = v => {
    if (typeof v !== 'string' || !v || v.length > 200) throw fail(400, 'Enter your password.')
    return v
  }

  async function join(db, c, input) {
    const email = mail(input.email), pass = secret(input.pass), name = named(input.name)
    if (pass.length < 10) throw fail(400, 'Use at least 10 characters.')
    await guard(db, c.who, 'join')
    await count(db, c.who, 'join')
    const r = (await db.query('insert into riders (email, name, pass) values ($1, $2, $3) on conflict do nothing returning id::int, email, name, phone', [email, name, await hash(pass)])).rows[0]
    if (!r) throw fail(409, 'That email already has an account. Sign in instead.')
    return start(db, c, r)
  }

  async function enter(db, c, input) {
    const email = mail(input.email), pass = secret(input.pass), by = 'mail ' + sha(email)
    await guard(db, c.who, 'login')
    await guard(db, by, 'name')
    const r = (await db.query('select id::int, email, name, phone, pass from riders where email = $1', [email])).rows[0]
    if (!await matches(pass, r ? r.pass : NOBODY) || !r) {
      await count(db, c.who, 'login')
      await count(db, by, 'name')
      throw fail(401, 'That email and password don’t match.')
    }
    return start(db, c, r)
  }

  async function leave(db, c) {
    if (c.rider) await db.query('delete from rider_sessions where token = $1', [sha(c.rider)])
    c.cookie = cookie('', 0)
    return { ok: true }
  }

  async function mine(db, { me }) {
    const { rows } = await db.query(`select t.code, r.stop, r.platform, r.issue, r.answer, riders, status, t.created_at, seen_at, crew_at, fixed_at, l.code share,
      coalesce(t.note, t.name, t.phone, t.email, t.photo) is not null added
      from tickets t join reports r on r.id = t.report_id left join links l on (l.stop, l.platform, l.issue) = (r.stop, r.platform, r.issue)
      where t.rider = $1 and r.issue <> 4 order by t.created_at desc limit 100`, [me.id])
    const claims = (await db.query('select t.ref, t.created_at from tickets t join reports r on r.id = t.report_id where lower(t.email) = $1 and t.rider is null and t.refused is distinct from $2 and r.issue <> 4 order by t.created_at desc limit 20', [me.email, me.id])).rows
    return { ...known(me), reports: rows.map(r => ({ ...r, code: ticketText(r.code) })), claims }
  }

  async function claim(db, { who, me }, { ref, yes, code }) {
    if (typeof ref !== 'string' || !REF.test(ref) || typeof yes !== 'boolean') throw fail(400, 'No such report.')
    await guard(db, who, 'miss')
    const theirs = 'ref = $2 and lower(email) = $3 and rider is null and (select issue from reports where id = report_id) <> 4 returning ref'
    const { rows } = yes
      ? await db.query(`update tickets set rider = $1 where code = $4 and ${theirs}`, [me.id, ref, me.email, clean(code)])
      : await db.query(`update tickets set refused = $1 where ${theirs}`, [me.id, ref, me.email])
    if (!rows.length) { await count(db, who, 'miss'); throw fail(400, yes ? 'That isn’t the code for this report.' : 'No such report.') }
    return { ok: true }
  }

  const phoned = v => {
    const phone = text(v)
    if (phone && (phone.length > 20 || phone.replace(/\D/g, '').length < 10)) throw fail(400, 'Use 10 digits, or leave it empty.')
    return phone || null
  }
  const profile = async (db, { me }, input) =>
    known((await db.query('update riders set name = $2, phone = $3 where id = $1 returning email, name, phone', [me.id, named(input.name), phoned(input.phone)])).rows[0])

  async function newpass(db, c, { old, fresh }) {
    await guard(db, c.who, 'login')
    if (typeof old !== 'string' || typeof fresh !== 'string' || fresh.length < 10 || fresh.length > 200) throw fail(400, 'Use at least 10 characters.')
    if (old === fresh) throw fail(400, 'Pick a new password, not the same one.')
    const { pass } = (await db.query('select pass from riders where id = $1', [c.me.id])).rows[0]
    if (!await matches(old, pass)) { await count(db, c.who, 'login'); throw fail(400, 'That isn’t your current password.') }
    await db.query('update riders set pass = $2 where id = $1', [c.me.id, await hash(fresh)])
    await db.query('delete from rider_sessions where rider = $1 and token <> $2', [c.me.id, sha(c.rider)])
    return { ok: true }
  }

  async function forget(db, c) {
    await db.query('update tickets set name = null, phone = null, email = null where rider = $1', [c.me.id])
    await db.query('delete from riders where id = $1', [c.me.id])
    c.cookie = cookie('', 0)
    return { ok: true }
  }

  return { session, actions: {
    join: ['POST', join], enter: ['POST', enter], leave: ['POST', leave],
    mine: ['GET', mine, 'rider'], claim: ['POST', claim, 'rider'], profile: ['POST', profile, 'rider'],
    newpass: ['POST', newpass, 'rider'], forget: ['POST', forget, 'rider']
  } }
}
