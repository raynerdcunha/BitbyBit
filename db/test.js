const { test, before } = require('node:test'), assert = require('assert')
const { run } = require('../api/_core'), setup = require('./setup'), places = require('./places')
let pg, db
const call = (method, action, input, ip = '1.1.1.1', token, rider, device) => run(db, method, action, input, { ip, near: 'Edmonton', token, rider, device }, 'test-secret')
const { hash } = require('../api/_staff')
// Signs in, swaps the first password for a new one, and returns a way to make calls as that person.
const signIn = async (user, pass, ip) => {
  const [status, data, cookie] = await call('POST', 'login', { user, pass }, ip)
  assert.equal(status, 200, data.error)
  assert.match(cookie, /HttpOnly; Secure; SameSite=Strict/)
  const token = cookie.match(/staff=([^;]+)/)[1], as = Object.assign((m, a, i) => call(m, a, i, ip, token), { token })
  if (data.me.must) {
    assert.equal((await as('GET', 'reports'))[0], 403)
    assert.equal((await as('POST', 'password', { old: pass, fresh: 'a new long password' }))[0], 200)
  }
  return as
}
const ADMIN = [['POST', 'assign'], ['GET', 'people'], ['POST', 'person'], ['POST', 'riders'], ['POST', 'member'], ['GET', 'logs'], ['GET', 'nets'], ['POST', 'block']]
const STAFF = [['GET', 'reports'], ['POST', 'move'], ['POST', 'take'], ['POST', 'give'], ['GET', 'details'], ['POST', 'password'], ['POST', 'prefs'], ['POST', 'everywhere'], ['GET', 'stops'], ...ADMIN]
const elevator = { stop: '0Corona', platform: 0, issue: 2, answer: 1 }

before(async () => {
  const { PGlite } = await import('@electric-sql/pglite')
  pg = new PGlite()
  db = { query: (q, p) => p || !q.includes(';') ? pg.query(q, p) : pg.exec(q) }
  await setup(db, [{ user: 'boss', name: 'Boss', role: 2, city: null, hash: await hash('first-pass') }])
})

test('every place gets one random code, and setup keeps them', async () => {
  const all = async () => (await db.query('select code, stop, platform, issue from links order by stop, platform, issue')).rows
  const first = await all()
  assert.equal(first.length, places.length)
  assert(first.every(r => /^[2-9a-z]{8}$/.test(r.code) && r.issue !== 4))
  await setup(db)
  assert.deepEqual(await all(), first)
})

test('a code opens its place, whatever the capitals', async () => {
  const { code } = (await db.query("select code from links where stop = '0Corona' and issue is null")).rows[0]
  assert.deepEqual((await call('GET', 'go', { code: code.toUpperCase() })).slice(0, 2), [200, { stop: '0Corona', platform: 0, issue: null }])
})

test('riders join one report and each get their own ticket', async () => {
  const [s1, a] = await call('POST', 'report', elevator), [, b] = await call('POST', 'report', { ...elevator, answer: 2 }, '2.2.2.2')
  assert.equal(s1, 200)
  assert.deepEqual([a.riders, b.riders], [1, 2])
  assert.notEqual(a.ticket, b.ticket)
  assert.match(a.ticket, /^[2-9A-Z]{4}-[2-9A-Z]{4}$/)
  assert.equal((await call('GET', 'go', { code: a.share }))[1].issue, 2)
  const [, t] = await call('POST', 'ticket', { code: a.ticket.toLowerCase() })
  assert.deepEqual([t.riders, t.answer, t.share], [2, 2, a.share])
  assert(!('id' in t))
})

test('undo takes back one rider, then the report', async () => {
  const ice = { stop: '0Stadium', platform: 0, issue: 0, answer: 0 }, code = async (x, ip) => (await call('POST', 'report', x, ip))[1].ticket
  const a = await code(ice, '8.8.8.1'), b = await code({ ...ice, answer: 2 }, '8.8.8.2')
  const now = async () => (await call('GET', 'open', {}))[1].filter(r => r.stop === '0Stadium').map(r => [r.riders, r.answer])
  assert.deepEqual(await now(), [[2, 2]])
  assert.equal((await call('POST', 'undo', { code: b }))[0], 200)
  assert.deepEqual(await now(), [[1, 0]])
  assert.equal((await call('POST', 'undo', { code: b }))[0], 404)
  await db.query("update reports set status = 1 where stop = '0Stadium' and issue = 0", [])
  assert.equal((await call('POST', 'undo', { code: a }))[0], 404)
  await db.query("update reports set status = 0 where stop = '0Stadium' and issue = 0", [])
  assert.equal((await call('POST', 'undo', { code: a }))[0], 200)
  assert.deepEqual(await now(), [])
})

test('poster codes open their stop', async () => {
  assert.equal((await call('GET', 'stops', {}))[0], 401)
  const all = (await (await signIn('boss', 'first-pass', '9.9.9.1'))('GET', 'stops', {}))[1]
  assert.equal((await call('GET', 'go', { code: all['0Corona'] }))[1].stop, '0Corona')
  assert.equal(Object.keys(all).length, places.filter(p => p[2] === null).length)
})

test('a fixed problem can be reported again as a new one', async () => {
  await db.query("update reports set status = 3 where stop = '0Corona'  and issue = 2", [])
  assert.equal((await call('POST', 'report', elevator, '3.3.3.3'))[1].riders, 1)
})

test('"I feel unsafe" is never joined, shared or listed', async () => {
  const unsafe = { stop: '0Churchill', platform: 0, issue: 4, answer: 2 }
  const [, a] = await call('POST', 'report', unsafe), [, b] = await call('POST', 'report', unsafe, '2.2.2.2')
  assert.deepEqual([a.riders, b.riders, a.share], [1, 1, null])
  assert((await call('GET', 'open', {}))[1].every(r => r.issue !== 4))
})

test('bad input is refused', async () => {
  const street = places.find(([s, p]) => !places.some(q => q[0] === s && q[1] === p && q[2] === 2))
  const bad = [{}, null, 'x', { ...elevator, stop: '0Nowhere' }, { ...elevator, stop: "0Corona'; drop table reports;--" }, { ...elevator, answer: 3 }, { ...elevator, answer: '1' }, { ...elevator, issue: -1 }, { ...elevator, platform: 1 }, { ...elevator, stop: ['0Corona'] }, { stop: street[0], platform: street[1], issue: 2, answer: 1 }]
  for (const x of bad) assert.equal((await call('POST', 'report', x, '4.4.4.4'))[0], 400, JSON.stringify(x))
  assert.equal((await call('GET', 'report', elevator))[0], 405)
  for (const a of ['constructor', '__proto__', 'nope']) assert.equal((await call('GET', a, {}))[0], 404)
  assert.equal((await call('GET', 'go', { code: ['a', 'b'] }, '4.4.4.4'))[0], 404)
})

test('guessing codes and spamming get stopped, but not for others', async () => {
  let last
  for (let i = 0; i < 21; i++) last = (await call('POST', 'ticket', { code: 'aaaaaaa' + i % 10 }, '5.5.5.5'))[0]
  assert.equal(last, 429)
  assert.equal((await call('GET', 'go', { code: 'aaaaaaaa' }, '6.6.6.6'))[0], 404)
  const { code } = (await db.query('select code from links limit 1')).rows[0]
  assert.equal((await call('GET', 'go', { code: 'aaaaaaaa' }, '5.5.5.5'))[0], 429)
  assert.equal((await call('GET', 'go', { code }, '5.5.5.5'))[0], 200)
  for (let i = 0; i < 11; i++) last = (await call('POST', 'login', { user: 'boss', pass: 'guess' + i }, '7.7.7.8'))[0]
  assert.equal(last, 429)
  for (let i = 0; i < 11; i++) last = (await call('POST', 'report', elevator, '7.7.7.7'))[0]
  assert.equal(last, 429)
  assert.equal((await call('POST', 'report', { ...elevator, issue: 4 }, '7.7.7.7'))[0], 200)
})

test('one Wi-Fi serves many devices, until the whole network is too much', async () => {
  const ip = '7.7.7.9', send = d => call('POST', 'report', { ...elevator, stop: '0Stadium', issue: 3 }, ip, undefined, undefined, d), find = (d, code) => call('POST', 'ticket', { code }, ip, undefined, undefined, d)
  const [, , cookie] = await call('GET', 'me', {}, ip)
  assert.match(cookie, /^device=[\w-]{22}; Path=\/api; HttpOnly; Secure; SameSite=Strict$/)
  assert.equal((await call('GET', 'me', {}, ip, undefined, undefined, 'a'))[2], undefined)
  let last, mine
  for (let i = 0; i < 11; i++) last = await send('a'), mine ||= last[1].ticket
  assert.equal(last[0], 429)
  for (let i = 0; i < 21; i++) last = await find('a', 'aaaaaaaa')
  assert.equal(last[0], 429)
  assert.equal((await find('b', mine))[0], 200)
  for (let i = 0; i < 90; i++) last = await send('b' + i)
  assert.equal(last[0], 200)
  assert.equal((await send('new'))[0], 429)
})

test('no network address is stored, and tables are closed to the public API', async () => {
  for (const t of ['hits', 'log', 'tickets', 'blocks']) assert(!(await db.query('select who from ' + t)).rows.some(r => /\d\.\d/.test(r.who)), t)
  const t = (await db.query("select relname, relrowsecurity from pg_class where relname in ('links', 'reports', 'tickets', 'hits', 'staff', 'sessions', 'log', 'blocks', 'riders', 'rider_sessions')")).rows
  assert(t.length === 10 && t.every(r => r.relrowsecurity))
})

test('nobody gets staff pages without signing in', async () => {
  for (const [m, a] of STAFF) {
    assert.equal((await call(m, a, {}))[0], 401, a)
    assert.equal((await call(m, a, {}, '1.1.1.1', 'made-up'))[0], 401, a)
  }
  assert.equal((await call('POST', 'login', { user: 'boss', pass: 'wrong' }))[0], 401)
  assert.equal((await call('POST', 'login', { user: "boss' or 1=1--", pass: 'x' }))[0], 401)
  assert.equal((await call('POST', 'login', { user: { a: 1 }, pass: ['x'] }))[0], 400)
})

test('admin adds an inspector, who only handles their own city', async () => {
  const boss = await signIn('boss', 'a new long password', '9.9.9.2')
  const [, made] = await boss('POST', 'person', { op: 'add', user: 'Dana', name: 'Dana', city: 0 })
  assert.equal(made.user, 'dana')
  assert.equal((await boss('POST', 'person', { op: 'add', user: 'dana', name: 'Other', city: 1 }))[0], 409)
  const dana = await signIn('dana', made.pass, '9.9.9.3')
  for (const [m, a] of ADMIN) assert.equal((await dana(m, a, {}))[0], 403, a)

  const [, mine] = await call('POST', 'report', { stop: '0Clareview', platform: 0, issue: 0, answer: 2 }, '9.9.9.4')
  await call('POST', 'report', { stop: '1Chinook', platform: 0, issue: 0, answer: 2 }, '9.9.9.4')
  await call('POST', 'report', { stop: '0Clareview', platform: 0, issue: 4, answer: 2 }, '9.9.9.4')
  const seen = (await dana('GET', 'reports'))[1].reports
  assert(seen.every(r => r.stop[0] === '0') && seen.some(r => r.issue === 4))
  assert((await dana('GET', 'stops'))[1]['1Chinook'] === undefined)
  const far = (await boss('GET', 'reports'))[1].reports.find(r => r.stop === '1Chinook')
  assert.equal((await dana('POST', 'take', { id: far.id }))[0], 409)
  assert.deepEqual((await dana('GET', 'details', { id: String(far.id) }))[1], [])

  const near = seen.find(r => r.stop === '0Clareview' && r.issue === 0)
  assert.equal((await call('POST', 'add', { code: mine.ticket, note: 'By the ramp', email: 'sam@mail.example', photo: 'data:image/jpeg;base64,AAAA' }, '9.9.9.4'))[0], 200)
  assert.equal((await call('POST', 'add', { code: mine.ticket, photo: 'data:image/svg+xml,<svg>' }, '9.9.9.4'))[0], 400)
  const [d] = (await dana('GET', 'details', { id: String(near.id) }))[1]
  assert.deepEqual([d.note, d.email, d.who], ['By the ramp', 'sam@mail.example', undefined])
  const ticket = (await call('POST', 'ticket', { code: mine.ticket }))[1]
  assert(ticket.added && !JSON.stringify(ticket).includes('sam@'))

  assert.equal((await dana('POST', 'move', { id: near.id, from: 0, to: 2 }))[0], 400)
  assert.equal((await dana('POST', 'move', { id: near.id, from: 0, to: 1 }))[0], 400)
  assert.equal((await dana('POST', 'move', { id: near.id, from: 1, to: 2 }))[0], 403)
  assert.equal((await dana('POST', 'take', { id: near.id }))[0], 200)
  for (const to of [2, 3]) assert.equal((await dana('POST', 'move', { id: near.id, from: to - 1, to }))[0], 200)
  assert.equal((await dana('POST', 'move', { id: near.id, from: 1, to: 2 }))[0], 409)
  const done = (await call('POST', 'ticket', { code: mine.ticket }))[1]
  assert(done.status === 3 && done.seen_at && done.crew_at && done.fixed_at)
  await call('POST', 'report', { stop: '0Clareview', platform: 0, issue: 0, answer: 1 }, '9.9.9.5')
  assert.equal((await dana('POST', 'move', { id: near.id, from: 3, to: 2 }))[0], 409)

  const logs = async (q = {}) => (await boss('GET', 'logs', q))[1].rows
  assert((await logs()).some(l => l.name === 'Dana' && l.what === 'Ice or snow at Clareview marked fixed' && l.city === 0))
  const team = (await boss('GET', 'people'))[1]
  assert(team.length === 1 && !('pass' in team[0]))
  const { who } = (await logs({ kind: 'rep' })).find(x => x.what === 'New report: Ice or snow at Chinook')
  await boss('POST', 'block', { who, on: true })
  assert.equal((await call('POST', 'report', { stop: '0Stadium', platform: 0, issue: 1, answer: 1 }, '9.9.9.4'))[0], 403)
  assert.equal((await call('POST', 'report', { stop: '0Stadium', platform: 0, issue: 4, answer: 1 }, '9.9.9.4'))[0], 200)
  await boss('POST', 'block', { who, on: false })
  assert.equal((await call('POST', 'report', { stop: '0Stadium', platform: 0, issue: 1, answer: 1 }, '9.9.9.4'))[0], 200)

  const [, again] = await boss('POST', 'person', { op: 'reset', user: 'dana' })
  assert.equal((await dana('GET', 'reports'))[0], 401)
  const back = await signIn('dana', again.pass, '9.9.9.6')
  await boss('POST', 'person', { op: 'active', user: 'dana', active: false })
  assert.equal((await back('GET', 'reports'))[0], 401)
  assert.equal((await call('POST', 'login', { user: 'dana', pass: 'a new long password' }, '9.9.9.6'))[0], 403)
  assert.equal((await boss('POST', 'person', { op: 'reset', user: 'boss' }))[0], 404)
  await boss('POST', 'logout')
  assert.equal((await boss('GET', 'reports'))[0], 401)
})

// Makes a rider account and returns a way to make calls as that rider.
const rider = async (email, ip) => {
  const [status, data, cookie] = await call('POST', 'join', { email, pass: 'practice-only', name: 'Sam' }, ip)
  assert.equal(status, 200, data.error)
  assert.match(cookie, /^rider=[\w-]{43}; Path=\/api; HttpOnly; Secure; SameSite=Strict/)
  const token = cookie.match(/rider=([^;]+)/)[1]
  return Object.assign((m, a, i) => call(m, a, i, ip, undefined, token), { token })
}
const RIDER = [['GET', 'mine'], ['POST', 'claim'], ['POST', 'profile'], ['POST', 'newpass'], ['POST', 'forget'], ['POST', 'leaveall'], ['POST', 'myprefs']]

test('rider accounts are closed to everyone else, and open nothing for staff pages', async () => {
  const sam = await rider(' Sam@Mail.example ', '20.0.0.1')
  assert.deepEqual((await sam('GET', 'mine'))[1].me, { role: 0, email: 'sam@mail.example', name: 'Sam', phone: null, must: false, prefs: {}, devices: 1 })
  for (const [m, a] of RIDER) {
    assert.equal((await call(m, a, {}))[0], 401, a)
    assert.equal((await call(m, a, {}, '1.1.1.1', sam.token, 'made-up'))[0], 401, a)
  }
  for (const [m, a] of STAFF) assert.equal((await call(m, a, {}, '1.1.1.1', sam.token, sam.token))[0], 401, a)
  const boss = await signIn('boss', 'a new long password', '20.0.0.2')
  assert.equal((await call('GET', 'mine', {}, '20.0.0.2', undefined, boss.token))[0], 401)
  assert.equal((await call('POST', 'join', { email: 'SAM@mail.example', pass: 'something else', name: 'X' }, '20.0.0.3'))[0], 409)
  for (const x of [{}, { email: 'a@b.ca', pass: 'short', name: 'A' }, { email: 'nope', pass: 'practice-only', name: 'A' }, { email: 'a@b.ca', pass: 'practice-only' }, { email: { a: 1 }, pass: ['x'], name: 'A' }]) assert.equal((await call('POST', 'join', x, '20.0.0.3'))[0], 400)
  const wrong = await call('POST', 'enter', { email: 'sam@mail.example', pass: 'wrong' }, '20.0.0.4'), none = await call('POST', 'enter', { email: 'nobody@mail.example', pass: 'wrong' }, '20.0.0.4')
  assert.deepEqual(wrong, none)
  assert.equal(wrong[0], 401)
  let last
  for (let i = 0; i < 10; i++) last = (await call('POST', 'enter', { email: 'sam@mail.example', pass: 'guess' + i }, '20.0.0.4'))[0]
  assert.equal(last, 429)
  for (let i = 0; i < 6; i++) last = (await call('POST', 'join', { email: `x${i}@mail.example`, pass: 'practice-only', name: 'X' }, '20.0.0.5'))[0]
  assert.equal(last, 429)
  assert.equal((await sam('POST', 'newpass', { old: 'nope', fresh: 'practice-only-2' }))[0], 400)
  assert.equal((await sam('POST', 'newpass', { old: 'practice-only', fresh: 'practice-only-2' }))[0], 200)
  assert.equal((await call('POST', 'enter', { email: 'sam@mail.example', pass: 'practice-only-2' }, '20.0.0.6'))[0], 200)
  assert.equal((await sam('POST', 'profile', { name: 'Sam T', phone: '780 555 0100' }))[1].me.phone, '780 555 0100')
  await sam('POST', 'leave')
  assert.equal((await sam('GET', 'mine'))[0], 401)
})

test('reports sent while signed in are linked, "I feel unsafe" never is', async () => {
  const kim = await rider('kim@mail.example', '21.0.0.1')
  const [, a] = await kim('POST', 'report', { stop: '1Rundle', platform: 0, issue: 0, answer: 1 }), [, b] = await kim('POST', 'report', { stop: '1Rundle', platform: 0, issue: 4, answer: 1 })
  assert.deepEqual([a.linked, b.linked], [true, false])
  await kim('POST', 'add', { code: b.ticket, email: 'kim@mail.example' })
  const me = (await kim('GET', 'mine'))[1]
  assert.deepEqual([me.reports.map(r => r.code), me.claims], [[a.ticket], []])
  assert.equal((await call('POST', 'report', { stop: '1Rundle', platform: 0, issue: 1, answer: 1 }, '21.0.0.2'))[1].linked, false)
})

test('an older report shows only its date until its code is given, and "not mine" sticks', async () => {
  const send = async (issue, ip = '22.0.0.1') => {
    const { ticket } = (await call('POST', 'report', { stop: '1Zoo', platform: 0, issue, answer: 1 }, ip))[1]
    assert.equal((await call('POST', 'add', { code: ticket, note: 'Secret spot', email: 'Lee@Mail.example' }, ip))[0], 200)
    return ticket
  }
  const one = await send(0), two = await send(1)
  await send(4)
  const lee = await rider('lee@mail.example', '22.0.0.2'), other = await rider('eve@mail.example', '22.0.0.3'), claims = async () => (await lee('GET', 'mine'))[1].claims
  const all = await claims()
  assert.equal(all.length, 2)
  assert(all.every(q => Object.keys(q).join() === 'ref,created_at'))
  assert.deepEqual((await other('GET', 'mine'))[1].claims, [])
  const ref = (await call('POST', 'ticket', { code: one }))[1].ref, ref2 = (await call('POST', 'ticket', { code: two }))[1].ref
  assert.equal((await other('POST', 'claim', { ref, yes: true, code: one }))[0], 400)
  assert.equal((await other('POST', 'claim', { ref, yes: false }))[0], 400)
  for (const code of [undefined, 'aaaaaaaa', two]) assert.equal((await lee('POST', 'claim', { ref, yes: true, code }))[0], 400)
  assert.equal((await lee('POST', 'claim', { ref: "x' or 1=1", yes: true, code: one }))[0], 400)
  assert.equal((await lee('POST', 'claim', { ref, yes: true, code: one }))[0], 200)
  assert.equal((await lee('POST', 'claim', { ref: ref2, yes: false }))[0], 200)
  assert.deepEqual(await claims(), [])
  assert.deepEqual((await lee('GET', 'mine'))[1].reports.map(r => r.code), [one])

  assert.equal((await lee('POST', 'forget'))[0], 200)
  assert.equal((await lee('GET', 'mine'))[0], 401)
  assert.equal((await call('POST', 'ticket', { code: one }))[1].stop, '1Zoo')
  const left = (await db.query('select note, email, rider from tickets where ref = $1', [ref])).rows[0]
  assert.deepEqual(left, { note: 'Secret spot', email: null, rider: null })
})

test('guessing a report code from an account gets stopped', async () => {
  const { ticket } = (await call('POST', 'report', { stop: '1Zoo', platform: 0, issue: 3, answer: 1 }, '23.0.0.1'))[1]
  await call('POST', 'add', { code: ticket, email: 'ana@mail.example' }, '23.0.0.1')
  const ana = await rider('ana@mail.example', '23.0.0.2'), [{ ref }] = (await ana('GET', 'mine'))[1].claims
  let last
  for (let i = 0; i < 21; i++) last = (await ana('POST', 'claim', { ref, yes: true, code: 'aaaaaaaa' }))[0]
  assert.equal(last, 429)
})

const boss = ip => signIn('boss', 'a new long password', ip)
const hire = async (admin, user, city, ip) => {
  const { pass } = (await admin('POST', 'person', { op: 'add', user, name: user[0].toUpperCase() + user.slice(1), city }))[1]
  return signIn(user, pass, ip)
}
const lines = async (admin, q = {}) => (await admin('GET', 'logs', q))[1].rows

test('the site knows who is signed in from the cookie alone, for 48 hours', async () => {
  const who = async (token, rider) => (await call('GET', 'me', {}, '30.0.0.1', token, rider))[1].me
  assert.equal(await who(), null)
  assert.equal(await who('made-up', 'made-up'), null)
  const admin = await boss('30.0.0.1'), may = await rider('may@mail.example', '30.0.0.2')
  assert.deepEqual([(await who(admin.token)).role, (await who(undefined, may.token)).email], [2, 'may@mail.example'])
  assert.deepEqual([await who(may.token), await who(undefined, admin.token)], [null, null])
  for (const [t, ip, cookie] of [['sessions', '30.0.0.1', (await call('POST', 'login', { user: 'boss', pass: 'a new long password' }, '30.0.0.1'))[2]], ['rider_sessions', '30.0.0.2', (await call('POST', 'enter', { email: 'may@mail.example', pass: 'practice-only' }, '30.0.0.2'))[2]]]) {
    assert.match(cookie, /Max-Age=172800$/)
    const { h } = (await db.query(`select max(expires_at - now()) > interval '47 hours 59 minutes' and max(expires_at - now()) <= interval '48 hours' h from ${t}`)).rows[0]
    assert.equal(h, true)
  }
  await db.query("update rider_sessions set expires_at = now() - interval '1 minute'")
  assert.equal(await who(undefined, may.token), null)
  assert.equal((await may('GET', 'mine'))[0], 401)
})

test('settings are kept on the account, for staff and riders', async () => {
  const admin = await boss('31.0.0.1'), zoe = await rider('zoe@mail.example', '31.0.0.2')
  await admin('POST', 'prefs', { th: 2, ez: true, junk: '<b>', sf: 'yes' })
  await zoe('POST', 'myprefs', { th: 1, sf: true })
  await zoe('POST', 'myprefs', { nt: true, th: 9 })
  const again = (await call('POST', 'enter', { email: 'zoe@mail.example', pass: 'practice-only' }, '31.0.0.3'))[1].me
  assert.deepEqual(again.prefs, { th: 1, sf: true, nt: true })
  assert.deepEqual((await admin('GET', 'reports'))[1].me.prefs, { th: 2, ez: true })
  const pre = (await call('POST', 'join', { email: 'pre@mail.example', pass: 'practice-only', name: 'Pre', prefs: { th: 3, x: 1 } }, '31.0.0.4'))[1].me
  assert.deepEqual(pre.prefs, { th: 3 })
})

test('the server works out the priority and the order', async () => {
  const send = (stop, issue, answer, n = 1) => Promise.all(Array.from({ length: n }, (_, i) => call('POST', 'report', { stop, platform: 0, issue, answer }, '32.0.0.' + i)))
  await send('0Belvedere', 0, 0)
  await send('0Belvedere', 1, 2, 4)
  await send('0Belvedere', 4, 0)
  const admin = await boss('32.0.1.1'), all = (await admin('GET', 'reports'))[1].reports, here = all.filter(r => r.stop === '0Belvedere')
  assert.deepEqual(here.map(r => [r.issue, r.score, r.hot]), [[4, 22, false], [1, 73, true], [0, 22, false]])
  assert(all.findIndex(r => r.issue !== 4) > all.findLastIndex(r => r.issue === 4))
  assert.equal((await call('GET', 'open'))[1].find(r => r.stop === '0Belvedere' && r.issue === 1).score, 73)
})

test('admin edits people, and nobody else can', async () => {
  const admin = await boss('33.0.0.1'), ivy = await hire(admin, 'ivy', 0, '33.0.0.2'), una = await rider('una@mail.example', '33.0.0.3')
  const sent = (await una('POST', 'report', { stop: '1Heritage', platform: 0, issue: 0, answer: 1 }))[1].ticket
  await una('POST', 'report', { stop: '1Heritage', platform: 0, issue: 4, answer: 1 })
  for (const as of [ivy, una]) for (const [m, a] of ADMIN) assert([401, 403].includes((await as(m, a, { op: 'reset', user: 'boss', id: 1 }))[0]), a)

  const change = x => admin('POST', 'person', { op: 'save', user: 'ivy', name: 'Ivy', to: 'ivy', city: 0, ...x })
  assert.equal((await change({ to: 'boss' }))[0], 409)
  assert.equal((await change({ to: 'a b' }))[0], 400)
  assert.equal((await change({ name: '' }))[0], 400)
  assert.equal((await change({ city: 1 }))[0], 200)
  assert.equal((await ivy('GET', 'reports'))[1].me.city, 1)
  assert.equal((await change({ to: 'ivy.b', city: 1 }))[0], 200)
  assert.equal((await ivy('GET', 'reports'))[0], 401)
  assert.equal((await call('POST', 'login', { user: 'ivy.b', pass: 'a new long password' }, '33.0.0.4'))[0], 200)

  const find = async q => (await admin('POST', 'riders', { q }))[1].rows, [u] = await find('UNA@')
  assert.deepEqual([u.name, u.reports, u.devices, 'pass' in u], ['Sam', 1, 1, false])
  assert.equal((await find('%')).length, 0)
  await rider('other@mail.example', '33.0.0.5')
  await call('POST', 'add', { code: (await call('POST', 'report', { stop: '1Heritage', platform: 0, issue: 1, answer: 1 }, '33.0.0.6'))[1].ticket, email: 'new@mail.example', note: 'Secret spot' }, '33.0.0.6')
  const edit = x => admin('POST', 'member', { op: 'save', id: u.id, name: 'Una', email: 'una@mail.example', phone: '', ...x })
  assert.equal((await edit({ email: 'other@mail.example' }))[0], 409)
  assert.equal((await edit({ email: 'nope' }))[0], 400)
  assert.equal((await edit({ email: 'new@mail.example', phone: '780 555 0100' }))[0], 200)
  assert.equal((await una('GET', 'mine'))[0], 401)
  const back = (await call('POST', 'enter', { email: 'new@mail.example', pass: 'practice-only' }, '33.0.0.3'))[2].match(/rider=([^;]+)/)[1]
  const now = (await call('GET', 'mine', {}, '33.0.0.3', undefined, back))[1]
  assert.deepEqual([now.reports.map(r => r.code), now.claims.map(q => Object.keys(q).join())], [[sent], ['ref,created_at']])

  const { pass } = (await admin('POST', 'member', { op: 'reset', id: u.id }))[1]
  assert.equal((await call('GET', 'mine', {}, '33.0.0.3', undefined, back))[0], 401)
  const [, fresh, cookie] = await call('POST', 'enter', { email: 'new@mail.example', pass }, '33.0.0.3'), t = cookie.match(/rider=([^;]+)/)[1]
  assert.equal(fresh.me.must, true)
  assert.equal((await call('GET', 'mine', {}, '33.0.0.3', undefined, t))[0], 403)
  assert.equal((await call('POST', 'newpass', { old: pass, fresh: 'practice-only-3' }, '33.0.0.3', undefined, t))[0], 200)
  await admin('POST', 'member', { op: 'active', id: u.id, active: false })
  assert.equal((await call('GET', 'mine', {}, '33.0.0.3', undefined, t))[0], 401)
  assert.equal((await call('POST', 'enter', { email: 'new@mail.example', pass: 'practice-only-3' }, '33.0.0.3'))[0], 403)

  const all = JSON.stringify(await lines(admin))
  assert(all.includes('Changed a rider’s name, email and phone: Una') && all.includes('Changed Ivy’s username') && all.includes('Moved Ivy to Calgary'))
  for (const x of ['new@mail', 'una@mail', '0100', 'ivy.b', pass]) assert(!all.includes(x), x)
})

test('signing out of all devices ends that person’s sign-ins and nobody else’s', async () => {
  const admin = await boss('34.0.0.1'), abe = await hire(admin, 'abe', 0, '34.0.0.2'), abe2 = await signIn('abe', 'a new long password', '34.0.0.3'), liv = await hire(admin, 'liv', 0, '34.0.0.4')
  const gil = await rider('gil@mail.example', '34.0.0.5'), ned = await rider('ned@mail.example', '34.0.0.6')
  const gil2 = (await call('POST', 'enter', { email: 'gil@mail.example', pass: 'practice-only' }, '34.0.0.7'))[2].match(/rider=([^;]+)/)[1]
  const ok = async () => [(await abe('GET', 'reports'))[0], (await abe2('GET', 'reports'))[0], (await liv('GET', 'reports'))[0], (await gil('GET', 'mine'))[0], (await call('GET', 'mine', {}, '34.0.0.7', undefined, gil2))[0], (await ned('GET', 'mine'))[0]]
  assert.equal((await abe('GET', 'reports'))[1].me.devices, 2)
  assert.equal((await gil('GET', 'mine'))[1].me.devices, 2)
  const [, , cookie] = await abe('POST', 'everywhere')
  assert.match(cookie, /^staff=;.*Max-Age=0$/)
  assert.deepEqual(await ok(), [401, 401, 200, 200, 200, 200])
  await gil('POST', 'leaveall')
  assert.deepEqual(await ok(), [401, 401, 200, 401, 401, 200])
  assert.equal((await liv('POST', 'person', { op: 'out', user: 'abe' }))[0], 403)
  await admin('POST', 'person', { op: 'out', user: 'liv' })
  await admin('POST', 'member', { op: 'out', id: (await admin('POST', 'riders', { q: 'ned@' }))[1].rows[0].id })
  assert.deepEqual(await ok(), [401, 401, 401, 401, 401, 401])
  assert.equal((await call('POST', 'login', { user: 'liv', pass: 'a new long password' }, '34.0.0.4'))[0], 200)
  const said = (await lines(admin, { kind: 'in' })).map(l => l.name + ': ' + l.what)
  for (const x of ['Abe: Signed out of all devices', 'Sam: Signed out of all devices', 'Boss: Signed Liv out of all devices', 'Boss: Signed a rider out of all devices: Sam']) assert(said.includes(x), x)
})

test('the log tells what happened, who and where, by city, and keeps going', async () => {
  const admin = await boss('35.0.0.1'), kit = await hire(admin, 'kit', 1, '35.0.0.2'), eli = await rider('eli@mail.example', '35.0.0.3')
  const { ticket } = (await eli('POST', 'report', { stop: '1Sunalta', platform: 0, issue: 3, answer: 1 }))[1]
  await call('POST', 'report', { stop: '1Sunalta', platform: 0, issue: 3, answer: 1 }, '35.0.0.4')
  await eli('POST', 'add', { code: ticket, note: 'x' })
  await eli('POST', 'report', { stop: '1Sunalta', platform: 0, issue: 4, answer: 1 })
  await call('POST', 'login', { user: 'secret-typo', pass: 'hunter22' }, '35.0.0.4')
  await call('POST', 'enter', { email: 'typed@mail.example', pass: 'hunter22' }, '35.0.0.4')
  await call('POST', 'enter', { email: 'eli@mail.example', pass: 'hunter22' }, '35.0.0.4')
  const id = (await kit('GET', 'reports'))[1].reports.find(r => r.stop === '1Sunalta' && r.issue === 3).id
  await kit('POST', 'take', { id })
  await kit('POST', 'logout')

  const cal = await lines(admin, { city: '1' }), edm = await lines(admin, { city: '0' }), at = w => cal.find(l => l.what.includes(w))
  assert(cal.every(l => l.city !== 0) && edm.every(l => l.city !== 1))
  assert(!edm.some(l => l.what.includes('Sunalta') || l.name === 'Kit'))
  const made = at('New report: Lights out at Sunalta')
  assert.deepEqual([made.name, made.code, made.near, made.city], ['Sam', ticket, 'Edmonton', 1])
  assert.deepEqual([at('Joined a report: Lights out').name, at('Added details').code, at('Took Lights out at Sunalta').name], ['Rider without an account', ticket, 'Kit'])
  const unsafe = at('I feel unsafe at Sunalta')
  assert.deepEqual([unsafe.name, unsafe.code, unsafe.who], ['Rider', null, made.who])
  assert.deepEqual(cal.filter(l => l.what === 'Wrong password').slice(0, 3).map(l => [l.name, l.city]), [['Sam', null], ['Unknown account', null], ['Unknown account', null]])
  assert(['Signed in', 'Signed out'].every(w => cal.some(l => l.what === w && l.name === 'Kit')))
  assert(!/hunter22|secret-typo|typed@|35\.0\.0/.test(JSON.stringify((await db.query('select * from log')).rows)))
  const net = (await admin('GET', 'logs', { who: made.who, kind: 'adm', city: '0' }))[1]
  assert(net.reports === 2 && !net.blocked && net.rows.length > 3 && net.rows.every(l => l.who === made.who))

  await eli('POST', 'forget')
  assert.equal((await lines(admin, { city: '1' })).find(l => l.id === made.id).name, 'Deleted account')
  await db.query("insert into log (kind, name, what, who, at) select 'in', 'Old', 'Signed in', 'x', now() - n * interval '30 days' from generate_series(1, 130) n")
  await setup(db)
  let before, n = 0, page
  const ids = new Set()
  do { page = (await admin('GET', 'logs', before ? { before: String(before) } : {}))[1]; page.rows.forEach(l => ids.add(l.id)); before = page.rows.at(-1).id; n++ } while (page.more)
  assert.deepEqual([ids.size, n], [(await db.query('select count(*)::int n from log')).rows[0].n, Math.ceil(ids.size / 50)])
})

test('a server problem never shows paths, SQL or code', async () => {
  const keep = console.error, broken = { query: async () => { throw Object.assign(new Error('relation "staff" does not exist at C:\\site\\api\\_core.js:12'), { code: '42P01' }) } }
  console.error = () => {}
  try {
    for (const [m, a, i] of [['GET', 'open', {}], ['POST', 'login', { user: 'boss', pass: 'x' }], ['POST', 'report', elevator], ['GET', 'me', {}], ['GET', 'reports', {}]])
      assert.deepEqual((await run(broken, m, a, i, { ip: '1.1.1.1', near: '', token: 't', rider: 't' }, 's')).slice(0, 2), [500, { error: 'Something went wrong. Try again.' }], a)
  } finally { console.error = keep }
})

test('a report has one owner, who alone moves it on', async () => {
  const admin = await boss('40.0.0.1'), ann = await hire(admin, 'ann', 0, '40.0.0.2'), bob = await hire(admin, 'bob', 0, '40.0.0.3'), cam = await hire(admin, 'cam', 1, '40.0.0.4')
  const send = async (stop, issue = 0) => {
    const { ticket } = (await call('POST', 'report', { stop, platform: 0, issue, answer: 1 }, '40.0.1.1'))[1]
    const { id } = (await admin('GET', 'reports'))[1].reports.filter(r => r.stop === stop && r.issue === issue && r.status < 3).at(-1)
    return { ticket, id }
  }
  const see = async (as, id) => (await as('GET', 'reports'))[1].reports.find(r => r.id === id), take = (as, id) => as('POST', 'take', { id }), move = (as, id, from, to) => as('POST', 'move', { id, from, to })
  const a = await send('0Southgate')
  let r = await see(ann, a.id)
  assert.deepEqual([r.status, r.owner, r.by, r.yours], [0, null, null, false])

  const both = await Promise.all([take(ann, a.id), take(bob, a.id)]), [won, lost] = both[0][0] === 200 ? both : [...both].reverse(), first = both[0][0] === 200 ? ann : bob, other = first === ann ? bob : ann, name = first === ann ? 'Ann' : 'Bob'
  assert.deepEqual([won[0], won[1].yours, won[1].status, lost[0], lost[1].error], [200, true, 1, 403, name + ' has this report.'])
  assert.deepEqual([(await see(other, a.id)).by, (await see(other, a.id)).yours], [name, false])
  for (const no of [move(other, a.id, 1, 2), move(other, a.id, 1, 0), other('POST', 'give', { id: a.id }), take(other, a.id)]) assert.equal((await no)[0], 403)
  for (const no of [take(cam, a.id), move(cam, a.id, 1, 2), cam('POST', 'give', { id: a.id })]) assert.equal((await no)[0], 409)
  assert.equal((await other('POST', 'assign', { id: a.id, to: 'bob' }))[0], 403)

  await call('POST', 'report', { stop: '0Southgate', platform: 0, issue: 0, answer: 2 }, '40.0.1.2')
  assert.equal((await see(first, a.id)).yours, true)
  assert.equal((await move(first, a.id, 1, 2))[0], 200)
  assert.equal((await first('POST', 'give', { id: a.id }))[1].status, 2)
  assert.equal((await move(first, a.id, 2, 3))[1].error, 'Take this report first.')
  assert.deepEqual((({ status, yours }) => [status, yours])((await take(other, a.id))[1]), [2, true])
  assert.equal((await move(admin, a.id, 2, 1))[0], 200)
  r = (await move(other, a.id, 1, 0))[1]
  assert.deepEqual([r.status, r.owner, r.seen_at], [0, null, null])

  const b = await send('0Southgate', 1), assign = (to, id = b.id) => admin('POST', 'assign', { id, to })
  for (const to of ['cam', 'boss', 'nobody', null]) assert.equal((await assign(to))[0], 400)
  assert.equal((await assign('ann'))[0], 200)
  r = await see(ann, b.id)
  assert.deepEqual([r.status, r.yours, r.by], [0, true, 'Ann'])
  const mine = (await ann('GET', 'reports'))[1].reports, spot = mine.findIndex(x => x.id === b.id)
  assert(mine.slice(0, spot).every(x => x.issue === 4 || (x.yours && !x.status)))
  assert.equal((await call('POST', 'ticket', { code: b.ticket }))[1].status, 0)
  assert.equal((await take(bob, b.id))[0], 403)
  assert.equal((await assign('bob'))[1].by, 'Bob')
  assert.equal((await take(ann, b.id))[0], 403)
  assert.equal((await take(bob, b.id))[1].status, 1)
  assert.deepEqual((({ status, by }) => [status, by])((await assign('ann'))[1]), [1, 'Ann'])
  assert.equal((await take(admin, b.id))[1].yours, true)
  assert.equal((await admin('POST', 'give', { id: b.id }))[1].owner, null)

  const u = await send('0Southgate', 4)
  await assign('ann', u.id)
  await assign('ann')
  await assign('ann', a.id)
  assert.equal((await see(bob, u.id)).by, 'Ann')
  assert.equal((await admin('GET', 'people'))[1].find(p => p.username === 'ann').open, 3)
  const [, renamed] = await admin('POST', 'person', { op: 'save', user: 'ann', name: 'Ann', to: 'ann.lee', city: 0 })
  assert.deepEqual([renamed, (await see(admin, b.id)).owner], [{ user: 'ann.lee', freed: 0 }, 'ann.lee'])
  assert.equal((await admin('POST', 'person', { op: 'save', user: 'ann.lee', name: 'Ann', to: 'ann.lee', city: 1 }))[1].freed, 3)
  assert.equal((await see(admin, b.id)).owner, null)
  await assign('bob')
  assert.equal((await admin('POST', 'person', { op: 'active', user: 'bob', active: false }))[1].freed, 1)
  assert.equal((await assign('bob'))[0], 400)

  await assign('ann.lee', (await send('1Zoo', 6)).id)
  await take(admin, b.id)
  await move(admin, b.id, 1, 2)
  await move(admin, b.id, 2, 3)
  assert.equal((await see(admin, (await send('0Southgate', 1)).id)).owner, null)

  const rae = await rider('rae@mail.example', '40.0.0.9')
  await rae('POST', 'report', { stop: '1Zoo', platform: 0, issue: 6, answer: 1 })
  const seen = JSON.stringify([await call('GET', 'open'), await call('POST', 'ticket', { code: a.ticket }), await call('POST', 'ticket', { code: b.ticket }), await rae('GET', 'mine')])
  assert(!/"(owner|by|yours)"|Boss|Ann|Bob|ann\.lee/.test(seen), seen)
  const said = (await lines(admin, { kind: 'adm' })).map(l => `${l.name}: ${l.what}`)
  for (const x of [name + ': Took Ice or snow at Southgate', name + ': Put Ice or snow at Southgate back in the pool', 'Boss: Assigned Blocked path at Southgate to Ann', 'Boss: Took Blocked path at Southgate over from Ann', 'Boss: 3 open reports from Ann went back to the pool']) assert(said.includes(x), x)
})

test('a share link shows progress, and others can follow it without the report code', async () => {
  const ip = '42.0.0.1', spot = { stop: '1Chinook', platform: 0, issue: 2, answer: 2 }
  const sent = (await call('POST', 'report', spot, ip))[1], code = sent.share, mine = sent.ticket.replace('-', '').toLowerCase()
  const now = (await call('GET', 'go', { code }, ip))[1].now
  assert.equal(now.status, 0)
  assert.equal(now.riders, 1)
  const [, f] = await call('POST', 'follow', { code }, '42.0.0.2')
  assert.equal(f.linked, false)
  assert.notEqual(f.follow, mine)
  await db.query("update reports set status = 2, crew_at = now() where stop = '1Chinook' and issue = 2", [])
  const seen = (await call('POST', 'followed', { code: f.follow }, '42.0.0.2'))[1]
  assert.equal(seen.status, 2)
  assert.equal(seen.riders, 1)
  for (const x of [now, f, seen]) assert.ok(!JSON.stringify(x).toLowerCase().includes(mine))
  for (const a of ['undo', 'add', 'ticket']) assert.equal((await call('POST', a, { code: f.follow }, '42.0.0.2'))[0], 404)

  const kim = await rider('follower@mail.example', '42.0.0.3')
  const [, a] = await kim('POST', 'follow', { code }), [, b] = await kim('POST', 'follow', { code })
  assert.equal(a.linked, true)
  assert.equal(a.follow, b.follow)
  assert.deepEqual((await kim('GET', 'mine'))[1].follows.map(x => [x.code, x.status]), [[a.follow, 2]])
  const [, too] = await kim('POST', 'report', spot)
  await kim('POST', 'undo', { code: too.ticket })
  assert.deepEqual((await kim('GET', 'mine'))[1].follows.map(x => x.code), [a.follow])
  await kim('POST', 'unfollow', { code: a.follow })
  assert.equal((await kim('GET', 'mine'))[1].follows.length, 0)

  await db.query("update reports set status = 3, fixed_at = now() where stop = '1Chinook' and issue = 2", [])
  assert.equal((await call('GET', 'go', { code }, ip))[1].now.status, 3)
  assert.equal((await call('POST', 'follow', { code }, ip))[0], 404)
  await db.query("update reports set fixed_at = now() - interval '3 days' where stop = '1Chinook' and issue = 2", [])
  assert.equal((await call('GET', 'go', { code }, ip))[1].now, undefined)
  const unsafe = (await db.query("select code from links where stop = '1Chinook' and issue = 4", [])).rows[0]
  await call('POST', 'report', { ...spot, issue: 4 }, ip)
  if (unsafe) {
    assert.equal((await call('GET', 'go', { code: unsafe.code }, ip))[1].now, undefined)
    assert.equal((await call('POST', 'follow', { code: unsafe.code }, ip))[0], 404)
  }
})
test('the demo answers every call the real server answers, in the same shape', async () => {
  const window = {}
  new Function('window', require('fs').readFileSync(__dirname + '/../demo.js', 'utf8'))(window)
  const { DEMO } = window, admin = await boss('41.0.0.1'), rae = await rider('demo@mail.example', '41.0.0.2')
  assert.deepEqual([...DEMO.actions].sort(), require('../api/_core').names.sort())
  const keys = o => Object.keys(Array.isArray(o) ? o[0] : o).sort(), same = (a, b, what) => assert.deepEqual(keys(a), keys(b), what)
  const sent = { stop: '1Zoo', platform: 0, issue: 3, answer: 1 }
  await DEMO.api('enter', { email: 'sam@mail.example', pass: DEMO.pass })
  const a = await DEMO.api('report', sent), [, b] = await rae('POST', 'report', sent)
  same(a, b, 'report')
  same(await DEMO.api('ticket', { code: a.ticket }), (await call('POST', 'ticket', { code: b.ticket }))[1], 'ticket')
  same((await DEMO.api('mine')).reports, (await rae('GET', 'mine'))[1].reports, 'mine')
  same((await DEMO.api('me')).me, (await rae('GET', 'me'))[1].me, 'rider')
  same(await DEMO.api('open'), (await call('GET', 'open'))[1], 'open')
  const x = await DEMO.api('follow', { code: a.share }), y = (await rae('POST', 'follow', { code: b.share }))[1]
  same(x, y, 'follow')
  same(await DEMO.api('followed', { code: x.follow }), (await call('POST', 'followed', { code: y.follow }))[1], 'followed')
  same((await DEMO.api('mine')).follows, (await rae('GET', 'mine'))[1].follows, 'follows')
  await DEMO.api('leave', {})
  await assert.rejects(DEMO.api('reports'), { status: 401 })
  await DEMO.api('login', { user: 'dana', pass: DEMO.pass })
  await assert.rejects(DEMO.api('people'), { status: 403 })
  await DEMO.api('login', { user: 'alex', pass: DEMO.pass })
  for (const [what, method, input, of = x => x] of [['reports', 'GET', {}, x => x.reports], ['reports', 'GET', {}, x => x.me], ['people', 'GET', {}], ['riders', 'POST', { q: '' }, x => x.rows], ['logs', 'GET', { city: 0 }, x => x.rows], ['nets', 'GET', {}]])
    same(of(await DEMO.api(what, input)), of((await admin(method, what, input))[1]), what)
})
