// What only the admin can do: people, riders, the log and blocked networks.
const { hash } = require('./_staff')
const CITY = ['Edmonton', 'Calgary'], PAGE = 50
const and = a => a.join(', ').replace(/, ([^,]*)$/, ' and $1')

module.exports = ({ fail, random, whole, text, mail, named, phoned, log }) => {
  const all = async (db, q, p = []) => (await db.query(q, p)).rows
  const taken = m => e => { throw e.code === '23505' ? fail(409, m) : e }

  const people = db => all(db, `select username, name, city, active, (select count(*)::int from sessions x where x.username = staff.username and expires_at > now()) devices,
    (select count(*)::int from reports where owner = staff.username and status < 3) open from staff where role = 1 order by name, username`)

  async function person(db, c, { op, user, name, to, city, active }) {
    const note = what => log(db, c, 'adm', what, { name: c.me.name })
    user = text(user).toLowerCase()
    const good = u => { if (!/^[a-z0-9._-]{3,30}$/.test(u)) throw fail(400, 'Use 3 to 30 letters or numbers for the username.'); return u }
    if (op === 'add') {
      good(user)
      name = named(name)
      if (!whole(city, 1)) throw fail(400, 'Pick a city.')
      const pass = random() + '-' + random()
      if (!(await all(db, 'insert into staff (username, name, role, city, pass) values ($1, $2, 1, $3, $4) on conflict do nothing returning username', [user, name, city, await hash(pass)])).length) throw fail(409, 'Someone already has that username.')
      await note(`Added ${name}, ${CITY[city]} inspector`)
      return { user, pass }
    }
    const s = (await all(db, 'select username, name, city from staff where username = $1 and role = 1', [user]))[0]
    if (!s) throw fail(404, 'No inspector has that username.')
    const out = () => db.query('delete from sessions where username = $1', [user])
    // Open reports they can no longer handle go back to the pool.
    const free = async (who, city) => {
      const n = (await all(db, 'update reports set owner = null where owner = $1 and status < 3 and ($2::int is null or left(stop, 1) <> $2::text) returning id', [who, city])).length
      if (n) await note(`${n} open report${n > 1 ? 's' : ''} from ${name || s.name} went back to the pool`)
      return n
    }
    if (op === 'save') {
      name = named(name)
      to = good(text(to).toLowerCase())
      if (!whole(city, 1)) throw fail(400, 'Pick a city.')
      const what = [name !== s.name && 'name', to !== user && 'username'].filter(Boolean)
      if (to !== user) {
        if ((await all(db, 'select 1 from staff where username = $1', [to])).length) throw fail(409, 'Someone already has that username.')
        await out()
      }
      await db.query('update staff set username = $2, name = $3, city = $4 where username = $1', [user, to, name, city]).catch(taken('Someone already has that username.'))
      if (what.length) await note(`Changed ${name}’s ${and(what)}`)
      if (city === s.city) return { user: to, freed: 0 }
      await note(`Moved ${name} to ${CITY[city]}`)
      return { user: to, freed: await free(to, city) }
    }
    if (op === 'active' && typeof active === 'boolean') {
      await db.query('update staff set active = $2 where username = $1', [user, active])
      if (!active) await out()
      await note(`Turned ${active ? 'on' : 'off'} ${s.name}’s account`)
      return { user, freed: active ? 0 : await free(user, null) }
    }
    if (op === 'reset') {
      const pass = random() + '-' + random()
      await db.query('update staff set pass = $2, must_change = true where username = $1', [user, await hash(pass)])
      await out()
      await note(`Gave ${s.name} a new password`)
      return { user, pass }
    }
    if (op === 'out') {
      await out()
      await log(db, c, 'in', `Signed ${s.name} out of all devices`, { name: c.me.name })
      return { user }
    }
    throw fail(400, 'That change is not possible.')
  }

  const RIDER = `select id::int, name, email, phone, active, (select count(*)::int from tickets t join reports r on r.id = t.report_id where t.rider = riders.id and issue <> 4) reports,
    (select count(*)::int from rider_sessions x where x.rider = riders.id and expires_at > now()) devices from riders`
  async function riders(db, c, { q, id }) {
    if (id !== undefined) return { rows: whole(id, 2 ** 31 - 1) ? await all(db, RIDER + ' where id = $1', [id]) : [], more: false }
    const rows = await all(db, RIDER + ' where strpos(lower(name), $1) > 0 or strpos(email, $1) > 0 order by lower(name), id limit 31', [text(q).toLowerCase().slice(0, 60)])
    return { rows: rows.slice(0, 30), more: rows.length > 30 }
  }

  async function member(db, c, { op, id, name, email, phone, active }) {
    const s = whole(id, 2 ** 31 - 1) && (await all(db, 'select id::int, name, email, phone from riders where id = $1', [id]))[0]
    if (!s) throw fail(404, 'That account is gone.')
    const note = (what, kind = 'adm') => log(db, c, kind, what, { name: c.me.name, rider: id }), out = () => db.query('delete from rider_sessions where rider = $1', [id])
    if (op === 'save') {
      name = named(name)
      email = mail(email)
      phone = phoned(phone)
      const what = [name !== s.name && 'name', email !== s.email && 'email', phone !== s.phone && 'phone'].filter(Boolean)
      if (!what.length) return { id }
      await db.query('update riders set name = $2, email = $3, phone = $4 where id = $1', [id, name, email, phone]).catch(taken('Another account has that email.'))
      if (email !== s.email) await out()
      await note(`Changed a rider’s ${and(what)}`)
      return { id }
    }
    if (op === 'active' && typeof active === 'boolean') {
      await db.query('update riders set active = $2 where id = $1', [id, active])
      if (!active) await out()
      await note(`Turned ${active ? 'on' : 'off'} a rider’s account`)
      return { id }
    }
    if (op === 'reset') {
      const pass = random() + '-' + random()
      await db.query('update riders set pass = $2, must_change = true where id = $1', [id, await hash(pass)])
      await out()
      await note('Gave a rider a new password')
      return { id, pass }
    }
    if (op === 'out') {
      await out()
      await note('Signed a rider out of all devices', 'in')
      return { id }
    }
    throw fail(400, 'That change is not possible.')
  }

  // One page of the log, newest first. A network's page shows everything from it, in both cities.
  async function logs(db, c, { kind, city, who, before }) {
    const net = typeof who === 'string' && /^[\w-]{22}$/.test(who) ? who : null
    const rows = await all(db, `select l.id::int, kind, case when l.name <> '' then l.name else coalesce(r.name, 'Deleted account') end as name,
        what || case when l.name <> '' and l.rider is not null then ': ' || r.name else '' end as what, who, near, city, code, at
      from log l left join riders r on r.id = l.rider
      where ($1::text is null or kind = $1) and ($2::int is null or city is null or city = $2) and ($3::text is null or who = $3)
        and ($4::int is null or (l.at, l.id) < (select at, id from log where id = $4)) order by l.at desc, l.id desc limit ${PAGE + 1}`,
    [!net && ['in', 'rep', 'adm'].includes(kind) ? kind : null, !net && /^[01]$/.test(city) ? +city : null, net, /^\d{1,9}$/.test(before) ? +before : null])
    const [n] = net ? await all(db, 'select (select count(*)::int from tickets where who = $1) reports, exists (select 1 from blocks where who = $1) blocked', [net]) : []
    return { rows: rows.slice(0, PAGE).map(({ code, ...r }) => ({ ...r, code: code && (code.slice(0, 4) + '-' + code.slice(4)).toUpperCase() })), more: rows.length > PAGE, ...n }
  }

  const nets = async db => ({
    blocked: await all(db, 'select b.who, count(t.code)::int reports, max(near) near from blocks b left join tickets t on t.who = b.who group by b.who, b.at order by b.at desc'),
    busy: await all(db, "select who, count(*)::int reports, max(near) near from tickets where created_at > now() - interval '7 days' and who is not null and who not in (select who from blocks) group by who having count(*) >= 4 order by 2 desc limit 20")
  })

  async function block(db, c, { who, on }) {
    if (!/^[\w-]{22}$/.test(who) || typeof on !== 'boolean') throw fail(400, 'That network can’t be blocked.')
    await db.query(on ? 'insert into blocks (who) values ($1) on conflict do nothing' : 'delete from blocks where who = $1', [who])
    await log(db, c, 'adm', `${on ? 'Blocked' : 'Unblocked'} a network`, { name: c.me.name })
    return { ok: true }
  }

  return { people: ['GET', people, 2], person: ['POST', person, 2], riders: ['POST', riders, 2], member: ['POST', member, 2], logs: ['GET', logs, 2], nets: ['GET', nets, 2], block: ['POST', block, 2] }
}
