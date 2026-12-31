const { test, before } = require('node:test'), assert = require('assert')
const { run } = require('../api/_core'), setup = require('./setup'), places = require('./places')
let pg, db
const call = (method, action, input, ip = '1.1.1.1', token, rider) => run(db, method, action, input, { ip, near: 'Edmonton', token, rider }, 'test-secret')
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
  for (let i = 0; i < 11; i++) last = (await call('POST', 'login', { user: 'boss', pass: 'guess' + i }, '7.7.7.8'))[0]
  assert.equal(last, 429)
  for (let i = 0; i < 11; i++) last = (await call('POST', 'report', elevator, '7.7.7.7'))[0]
  assert.equal(last, 429)
  assert.equal((await call('POST', 'report', { ...elevator, issue: 4 }, '7.7.7.7'))[0], 200)
})

test('no network address is stored, and tables are closed to the public API', async () => {
  for (const t of ['hits', 'log', 'tickets', 'blocks']) assert(!(await db.query('select who from ' + t)).rows.some(r => /\d\.\d/.test(r.who)), t)
  const t = (await db.query("select relname, relrowsecurity from pg_class where relname in ('links', 'reports', 'tickets', 'hits', 'staff', 'sessions', 'log', 'blocks', 'riders', 'rider_sessions')")).rows
  assert(t.length === 10 && t.every(r => r.relrowsecurity))
})

test('nobody gets staff pages without signing in', async () => {
  for (const [m, a] of [['GET', 'reports'], ['POST', 'move'], ['GET', 'details'], ['GET', 'office'], ['POST', 'person'], ['POST', 'block'], ['POST', 'password'], ['GET', 'stops']]) {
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
  for (const [m, a] of [['GET', 'office'], ['POST', 'person'], ['POST', 'block']]) assert.equal((await dana(m, a, {}))[0], 403, a)

  const [, mine] = await call('POST', 'report', { stop: '0Clareview', platform: 0, issue: 0, answer: 2 }, '9.9.9.4')
  await call('POST', 'report', { stop: '1Chinook', platform: 0, issue: 0, answer: 2 }, '9.9.9.4')
  await call('POST', 'report', { stop: '0Clareview', platform: 0, issue: 4, answer: 2 }, '9.9.9.4')
  const seen = (await dana('GET', 'reports'))[1]
  assert(seen.every(r => r.stop[0] === '0') && seen.some(r => r.issue === 4))
  assert((await dana('GET', 'stops'))[1]['1Chinook'] === undefined)
  const far = (await boss('GET', 'reports'))[1].find(r => r.stop === '1Chinook')
  assert.equal((await dana('POST', 'move', { id: far.id, from: 0, to: 1 }))[0], 409)
  assert.deepEqual((await dana('GET', 'details', { id: String(far.id) }))[1], [])

  const near = seen.find(r => r.stop === '0Clareview' && r.issue === 0)
  assert.equal((await call('POST', 'add', { code: mine.ticket, note: 'By the ramp', email: 'sam@mail.example', photo: 'data:image/jpeg;base64,AAAA' }, '9.9.9.4'))[0], 200)
  assert.equal((await call('POST', 'add', { code: mine.ticket, photo: 'data:image/svg+xml,<svg>' }, '9.9.9.4'))[0], 400)
  const [d] = (await dana('GET', 'details', { id: String(near.id) }))[1]
  assert.deepEqual([d.note, d.email, d.who], ['By the ramp', 'sam@mail.example', undefined])
  const ticket = (await call('POST', 'ticket', { code: mine.ticket }))[1]
  assert(ticket.added && !JSON.stringify(ticket).includes('sam@'))

  assert.equal((await dana('POST', 'move', { id: near.id, from: 0, to: 2 }))[0], 400)
  for (const to of [1, 2, 3]) assert.equal((await dana('POST', 'move', { id: near.id, from: to - 1, to }))[0], 200)
  assert.equal((await dana('POST', 'move', { id: near.id, from: 0, to: 1 }))[0], 409)
  const done = (await call('POST', 'ticket', { code: mine.ticket }))[1]
  assert(done.status === 3 && done.seen_at && done.crew_at && done.fixed_at)
  await call('POST', 'report', { stop: '0Clareview', platform: 0, issue: 0, answer: 1 }, '9.9.9.5')
  assert.equal((await dana('POST', 'move', { id: near.id, from: 3, to: 2 }))[0], 409)

  const office = (await boss('GET', 'office'))[1]
  assert(office.log.some(l => l.name === 'Dana' && l.what === 'Ice or snow at Clareview marked fixed'))
  assert(office.people.length > 1 && office.people.every(p => !('pass' in p)))
  const who = office.sent.find(x => x.stop === '1Chinook').who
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
const RIDER = [['GET', 'mine'], ['POST', 'claim'], ['POST', 'profile'], ['POST', 'newpass'], ['POST', 'forget']]
const STAFF = [['GET', 'reports'], ['POST', 'move'], ['GET', 'details'], ['GET', 'office'], ['POST', 'person'], ['POST', 'block'], ['POST', 'password'], ['GET', 'stops']]

test('rider accounts are closed to everyone else, and open nothing for staff pages', async () => {
  const sam = await rider(' Sam@Mail.example ', '20.0.0.1')
  assert.deepEqual((await sam('GET', 'mine'))[1].me, { email: 'sam@mail.example', name: 'Sam', phone: null })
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
