const { test, before } = require('node:test'), assert = require('assert')
const { run } = require('../api/_core'), setup = require('./setup'), places = require('./places')
let pg, db
const call = (method, action, input, ip = '1.1.1.1') => run(db, method, action, input, ip, 'test-secret')
const elevator = { stop: '0Corona', platform: 0, issue: 2, answer: 1 }

before(async () => {
  const { PGlite } = await import('@electric-sql/pglite')
  pg = new PGlite()
  db = { query: (q, p) => p || !q.includes(';') ? pg.query(q, p) : pg.exec(q) }
  await setup(db)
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
  assert.deepEqual(await call('GET', 'go', { code: code.toUpperCase() }), [200, { stop: '0Corona', platform: 0, issue: null }])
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
  const all = (await call('GET', 'stops', {}))[1]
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
  for (let i = 0; i < 11; i++) last = (await call('POST', 'report', elevator, '7.7.7.7'))[0]
  assert.equal(last, 429)
  assert.equal((await call('POST', 'report', { ...elevator, issue: 4 }, '7.7.7.7'))[0], 200)
})

test('no network address is stored, and tables are closed to the public API', async () => {
  assert(!(await db.query('select who from hits')).rows.some(r => r.who.includes('.')))
  const t = (await db.query("select relname, relrowsecurity from pg_class where relname in ('links', 'reports', 'tickets', 'hits')")).rows
  assert(t.length === 4 && t.every(r => r.relrowsecurity))
})
