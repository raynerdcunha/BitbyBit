// Sample people and pretend rules for demo.html and the Claude artifact. The real site never loads this file.
// It answers the same calls as api/, from memory, so nothing here is real and a reload starts over.
window.DEMO = (() => {
  const ISSUES = ['Ice or snow', 'Blocked path', 'Broken elevator', 'Lights out', 'I feel unsafe', 'Ticket machine', 'Vandalism']
  const CITY = ['Edmonton', 'Calgary'], STATUS = ['new', 'seen', 'on the way', 'fixed'], PASS = 'demo-only'
  const HERE = 'K7Q2MAdemo', BUSY = 'P3X9TDdemo'
  const fail = (status, error) => { throw Object.assign(Error(error), { status }) }
  const ago = min => new Date(Date.now() - min * 6e4).toISOString(), now = () => ago(0)
  const code = () => Array.from({ length: 8 }, () => '23456789ABCDEFGHJKMNPQRSTVWXYZ'[Math.random() * 30 | 0]).join('').replace(/^.{4}/, '$&-')
  const tidy = c => String(c ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '').replace(/^.{4}/, '$&-')
  // Demo links only: worked out from the place, so they open the same stop on any phone. Real codes are random and live in the database.
  const linkOf = (stop, platform, issue) => {
    let h = [...`${stop}|${platform}|${issue ?? ''}`].reduce((h, c) => Math.imul(h ^ c.codePointAt(0), 16777619) >>> 0, 2166136261)
    return Array.from({ length: 8 }, () => '23456789abcdefghjkmnpqrstvwxyz'[(h = Math.imul(h ^ h >>> 15, 2246822507) + 13 >>> 0) % 30]).join('')
  }
  const shareOf = r => r.issue === 4 ? null : linkOf(r.stop, r.platform, r.issue)
  const text = v => typeof v === 'string' ? v.trim() : ''
  let nid = 1

  const staff = [['alex', 'Alex', 2, null], ['dana', 'Dana', 1, 0], ['omar', 'Omar', 1, 1]].map(([username, name, role, city]) => ({ username, name, role, city, active: true, must: false, devices: 0, pass: PASS, prefs: {} }))
  const riders = [['sam@mail.example', 'Sam'], ['riley@mail.example', 'Riley']].map(([email, name], i) => ({ id: i + 1, email, name, phone: null, active: true, must: false, devices: 0, pass: PASS, prefs: {} }))
  const reports = [], tickets = [], logs = [], blocks = []
  let me = null

  const note = (kind, what, { name = '', city = null, code = null, who = HERE, at = now() } = {}) => logs.unshift({ id: nid++, kind, name, what, who, near: 'Edmonton', city, code, at })
  const place = r => `${ISSUES[r.issue]} at ${r.stop.slice(1)}`
  const rate = r => {
    const bad = [16, 28, 55][r.answer], many = Math.min(34, 6 + 4 * (r.riders - 1))
    return { stop: r.stop, platform: r.platform, issue: r.issue, answer: r.answer, riders: r.riders, status: r.status, bad, many, score: bad + many, hot: bad + many >= 69 }
  }
  const dates = r => ({ created_at: r.created_at, seen_at: r.seen_at, crew_at: r.crew_at, fixed_at: r.fixed_at })
  const known = a => a && (a.role ? { user: a.username, name: a.name, role: a.role, city: a.city } : { role: 0, email: a.email, name: a.name, phone: a.phone })
  const card = a => a && { ...known(a), must: a.must, prefs: a.prefs, devices: a.devices }

  const seed = (stop, issue, answer, count, status, min, owner = null) => {
    const r = { id: nid++, stop, platform: 0, issue, answer, riders: count, status, owner, created_at: ago(min), seen_at: status ? ago(min * .7) : null, crew_at: status > 1 ? ago(min * .4) : null, fixed_at: null }
    reports.push(r)
    for (let i = 0; i < count; i++) tickets.push({ code: code(), ref: 'demo-' + nid++, report: r, answer, who: stop === '0Stadium' ? BUSY : code().replace('-', ''), near: CITY[stop[0]], created_at: r.created_at, rider: null, refused: null })
    note('rep', 'New report: ' + place(r), { name: 'Rider' + (issue === 4 ? '' : ' without an account'), city: +stop[0], code: issue === 4 ? null : tickets.at(-1).code, who: tickets.at(-1).who, at: r.created_at })
    return r
  }
  seed('1Rundle', 2, 2, 5, 1, 190, 'omar')
  seed('1Chinook', 0, 1, 2, 0, 150)
  seed('0Churchill', 2, 2, 4, 2, 130, 'dana')
  seed('0Stadium', 6, 0, 4, 0, 75)
  seed('0Clareview', 0, 1, 3, 0, 60)
  seed('1Centre Street', 5, 1, 1, 0, 40)
  seed('0Century Park', 3, 1, 1, 0, 25)
  note('in', 'Signed in', { name: 'Omar', city: 1, at: ago(200) })
  note('in', 'Wrong password', { name: 'Unknown account', at: ago(90) })
  note('in', 'Signed in', { name: 'Dana', city: 0, at: ago(80) })
  logs.sort((a, b) => b.at < a.at ? -1 : 1)

  const mine = r => me.role === 2 || +r.stop[0] === me.city
  const show = r => ({ id: r.id, ...rate(r), ...dates(r), owner: r.owner, by: staff.find(s => s.username === r.owner)?.name ?? null, yours: r.owner === me.username })
  const find = id => reports.find(r => r.id === id && mine(r)) || fail(400, 'No such report.')
  const mayMove = r => {
    if (me.role === 2 || r.owner === me.username) return
    fail(403, r.owner ? `${show(r).by} has this report.` : 'Take this report first.')
  }
  const change = (r, what) => { note('adm', what, { name: me.name, city: +r.stop[0] }); return show(r) }
  const ticketOf = c => tickets.find(t => t.code === tidy(c)) || fail(404, 'No report has that code.')
  const noted = (what, t) => note('rep', `${what}: ${place(t.report)}`, { city: +t.report.stop[0], ...(t.report.issue === 4 ? { name: 'Rider' } : { code: t.code, name: t.rider?.name || 'Rider without an account' }) })
  const signIn = (a, pass, wrong) => {
    if (!a || a.pass !== pass) { note('in', 'Wrong password', { name: a?.name || 'Unknown account', city: a?.city ?? null }); fail(401, wrong) }
    if (!a.active) fail(403, 'This account is turned off. Ask your admin.')
    me = a
    a.devices = 1
    note('in', 'Signed in', { name: a.name, city: a.city ?? null })
    return { me: card(a) }
  }
  const signOut = what => { if (me) { note('in', what, { name: me.name, city: me.city ?? null }); me.devices = 0; me = null } return { ok: true } }
  const setPrefs = d => { Object.assign(me.prefs, d); return { ok: true } }
  const setPass = ({ old, fresh }) => {
    if (text(fresh).length < 10) fail(400, 'Use at least 10 characters.')
    if (old !== me.pass) fail(400, 'That isn’t your current password.')
    me.pass = fresh
    me.must = false
    note('adm', 'Changed their password', { name: me.name, city: me.city ?? null })
    return { ok: true }
  }
  const named = v => text(v) && text(v).length <= 30 ? text(v) : fail(400, 'Enter a name, up to 30 letters.')
  const mail = v => /^\S+@\S+\.\S+$/.test(text(v)) ? text(v).toLowerCase() : fail(400, 'That isn’t a full email.')
  // What the admin can do to an inspector or a rider alike.
  const manage = (a, op, active) => {
    if (op === 'active') { a.active = active; note('adm', `Turned ${active ? 'on' : 'off'} ${a.role ? a.name + '’s' : 'a rider’s'} account`, { name: me.name }) }
    else if (op === 'reset') { a.pass = code() + '-' + code(); a.must = true; note('adm', `Gave ${a.role ? a.name : 'a rider'} a new password`, { name: me.name }) }
    else if (op === 'out') note('in', `Signed ${a.role ? a.name : 'a rider'} out of all devices`, { name: me.name })
    else fail(400, 'That change is not possible.')
    if (op !== 'active' || !active) a.devices = 0
    return op === 'reset' ? { pass: a.pass } : {}
  }
  const free = (s, all) => {
    const gone = reports.filter(r => r.owner === s.username && r.status < 3 && (all || +r.stop[0] !== s.city))
    gone.forEach(r => { r.owner = null })
    return gone.length
  }
  const riderRow = r => ({ id: r.id, name: r.name, email: r.email, phone: r.phone, active: r.active, devices: r.devices, reports: tickets.filter(t => t.rider === r && t.report.issue !== 4).length })
  const nets = () => Object.values(tickets.reduce((o, t) => { (o[t.who] ||= { who: t.who, reports: 0, near: t.near }).reports++; return o }, {}))

  const follows = [], shared = r => ({ ...rate(r), ...dates(r), share: shareOf(r) })
  const followOf = c => follows.find(f => f.code === tidy(c) && reports.includes(f.report)) || fail(404, 'You don’t follow that any more.')

  // The third value in api/ is who may call it: 1 staff, 2 admin, 'rider' a signed-in rider.
  const ACTIONS = {
    me: [() => ({ me: card(me) })],
    go: [d => {
      for (const stop of Object.keys(__t.ST)) for (const platform of [0, 1]) for (const issue of [null, 0, 1, 2, 3, 5, 6]) if (linkOf(stop, platform, issue) === d.code) {
        const r = issue !== null && reports.findLast(r => shareOf(r) === d.code)
        return { stop, platform, issue, ...(r ? { now: shared(r) } : {}) }
      }
      fail(404, 'No stop has that code.')
    }],
    open: [() => reports.filter(r => r.status < 3 && r.issue !== 4).map(shared)],
    follow: [d => {
      const report = reports.findLast(r => r.status < 3 && shareOf(r) === d.code) || fail(404, 'That problem isn’t open any more.'), rider = me && !me.role ? me : null
      const f = rider && follows.find(f => f.report === report && f.rider === rider) || { code: code(), report, rider }
      if (!follows.includes(f)) follows.push(f)
      return { follow: f.code, linked: !!rider }
    }],
    followed: [d => shared(followOf(d.code).report)],
    unfollow: [d => { const i = follows.findIndex(f => f.code === tidy(d.code)); if (i >= 0) follows.splice(i, 1); return { ok: true } }],
    ticket: [d => { const t = ticketOf(d.code); return { ...rate(t.report), ...dates(t.report), share: shareOf(t.report), added: !!t.added, ref: t.ref } }],
    report: [d => {
      if (d.issue !== 4 && blocks.includes(HERE)) fail(403, 'Reports from this network are paused. You can still send “I feel unsafe”.')
      let r = d.issue !== 4 && reports.find(r => r.stop === d.stop && r.platform === d.platform && r.issue === d.issue && r.status < 3)
      if (r) { r.riders++; r.answer = Math.max(r.answer, d.answer) }
      else reports.push(r = { id: nid++, stop: d.stop, platform: d.platform, issue: d.issue, answer: d.answer, riders: 1, status: 0, owner: null, created_at: now(), seen_at: null, crew_at: null, fixed_at: null })
      const t = { code: code(), ref: 'demo-' + nid++, report: r, answer: d.answer, who: HERE, near: 'Edmonton', created_at: now(), rider: me && !me.role && d.issue !== 4 ? me : null, refused: null }
      tickets.push(t)
      noted(r.riders === 1 ? 'New report' : 'Joined a report', t)
      const { stop, platform, issue, ...rest } = rate(r)
      return { ...rest, ticket: t.code, share: shareOf(r), linked: !!t.rider }
    }],
    undo: [d => {
      const t = ticketOf(d.code), r = t.report
      if (r.status > 2 || r.status && r.riders === 1) fail(404, 'That report can’t be undone any more.')
      tickets.splice(tickets.indexOf(t), 1)
      if (--r.riders) r.answer = Math.max(...tickets.filter(x => x.report === r).map(x => x.answer))
      else reports.splice(reports.indexOf(r), 1)
      noted('Took back a report', t)
      return { ok: true }
    }],
    add: [d => {
      const t = ticketOf(d.code)
      t.added = Object.fromEntries(['note', 'name', 'phone', 'email', 'photo'].map(k => [k, d[k] || null]))
      noted('Added details', t)
      return { ok: true }
    }],

    enter: [d => signIn(riders.find(r => r.email === text(d.email).toLowerCase()), d.pass, 'That email and password don’t match.')],
    join: [d => {
      const email = mail(d.email), name = named(d.name)
      if (text(d.pass).length < 10) fail(400, 'Use at least 10 characters.')
      if (riders.some(r => r.email === email)) fail(409, 'That email already has an account. Sign in instead.')
      riders.push(me = { id: nid++, email, name, phone: null, active: true, must: false, devices: 1, pass: d.pass, prefs: { ...d.prefs } })
      note('in', 'Created an account', { name })
      return { me: card(me) }
    }],
    leave: [() => signOut('Signed out')],
    leaveall: [() => signOut('Signed out of all devices'), 'rider'],
    myprefs: [setPrefs, 'rider'],
    newpass: [setPass, 'rider'],
    profile: [d => { me.name = named(d.name); me.phone = text(d.phone) || null; return { me: card(me) } }, 'rider'],
    mine: [() => ({
      me: card(me),
      reports: tickets.filter(t => t.rider === me).reverse().map(t => ({ ...rate(t.report), ...dates(t.report), created_at: t.created_at, share: shareOf(t.report), added: !!t.added, code: t.code })),
      claims: tickets.filter(t => !t.rider && t.refused !== me && t.report.issue !== 4 && t.added?.email?.toLowerCase() === me.email).map(t => ({ ref: t.ref, created_at: t.created_at })),
      follows: follows.filter(f => f.rider === me && reports.includes(f.report)).reverse().map(f => ({ ...shared(f.report), code: f.code }))
    }), 'rider'],
    claim: [d => {
      const t = tickets.find(t => t.ref === d.ref && !t.rider)
      if (!t || d.yes && t.code !== tidy(d.code)) fail(400, d.yes ? 'That isn’t the code for this report.' : 'No such report.')
      if (d.yes) t.rider = me
      else t.refused = me
      return { ok: true }
    }, 'rider'],
    forget: [() => {
      note('in', 'Deleted their account', { name: 'Deleted account' })
      tickets.forEach(t => { if (t.rider === me) { t.rider = null; if (t.added) Object.assign(t.added, { name: null, phone: null, email: null }) } })
      riders.splice(riders.indexOf(me), 1)
      me = null
      return { ok: true }
    }, 'rider'],

    login: [d => signIn(staff.find(s => s.username === text(d.user).toLowerCase()), d.pass, 'That username and password don’t match.')],
    logout: [() => signOut('Signed out')],
    everywhere: [() => signOut('Signed out of all devices'), 1],
    prefs: [setPrefs, 1],
    password: [setPass, 1],
    stops: [() => Object.fromEntries(Object.keys(__t.ST).map(s => [s, linkOf(s, 0, null)])), 1],
    reports: [() => {
      const yours = r => r.yours && !r.status
      return { me: card(me), reports: reports.filter(mine).map(show).sort((a, b) => (b.issue === 4) - (a.issue === 4) || yours(b) - yours(a) || b.score - a.score || a.id - b.id) }
    }, 1],
    details: [d => tickets.filter(t => t.report.id === +d.id && mine(t.report)).map(t => ({ note: null, name: null, phone: null, email: null, photo: null, ...t.added, ...(me.role === 2 ? { who: t.who, near: t.near } : {}) })), 1],
    take: [d => {
      const r = find(d.id), past = r.owner !== me.username && show(r).by
      if (past && me.role === 1) mayMove(r)
      r.owner = me.username
      if (!r.status) { r.status = 1; r.seen_at = now() }
      return change(r, `Took ${place(r)}${past ? ` over from ${past}` : ''}`)
    }, 1],
    give: [d => { const r = find(d.id); mayMove(r); r.owner = null; return change(r, `Put ${place(r)} back in the pool`) }, 1],
    assign: [d => {
      const r = find(d.id), s = staff.find(s => s.username === d.to && s.active && s.city === +r.stop[0])
      if (!s) fail(400, 'Pick someone who can sign in and looks after that city.')
      r.owner = s.username
      return change(r, `Assigned ${place(r)} to ${s.name}`)
    }, 2],
    move: [d => {
      const r = find(d.id)
      mayMove(r)
      if (!d.from || r.status !== d.from || Math.abs(d.from - d.to) !== 1) fail(409, 'Someone else just changed this report.')
      r.status = d.to
      if (!d.to) r.owner = null
      ;['seen_at', 'crew_at', 'fixed_at'].forEach((k, i) => { r[k] = d.to > i ? r[k] || now() : null })
      return change(r, `${place(r)} marked ${STATUS[d.to]}`)
    }, 1],

    people: [() => staff.filter(s => s.role === 1).map(s => ({ username: s.username, name: s.name, city: s.city, active: s.active, devices: s.devices, open: reports.filter(r => r.owner === s.username && r.status < 3).length })), 2],
    person: [d => {
      const good = u => /^[a-z0-9._-]{3,30}$/.test(u) ? u : fail(400, 'Use 3 to 30 letters or numbers for the username.')
      const other = u => staff.some(s => s.username === u) && fail(409, 'Someone already has that username.')
      const user = text(d.user).toLowerCase()
      if (d.op === 'add') {
        const s = { username: good(user), name: named(d.name), role: 1, city: d.city, active: true, must: true, devices: 0, pass: code() + '-' + code(), prefs: {} }
        other(user)
        staff.push(s)
        note('adm', `Added ${s.name}, ${CITY[s.city]} inspector`, { name: me.name })
        return { user, pass: s.pass }
      }
      const s = staff.find(s => s.username === user && s.role === 1) || fail(404, 'No inspector has that username.')
      if (d.op !== 'save') return { user, ...manage(s, d.op, d.active), freed: d.op === 'active' && !d.active ? free(s, true) : 0 }
      const to = good(text(d.to).toLowerCase()), name = named(d.name), was = s.city
      if (to !== user) { other(to); reports.forEach(r => { if (r.owner === user) r.owner = to }) }
      Object.assign(s, { username: to, name, city: d.city })
      note('adm', was === d.city ? `Changed ${name}’s details` : `Moved ${name} to ${CITY[d.city]}`, { name: me.name })
      return { user: to, freed: free(s) }
    }, 2],
    riders: [d => {
      const q = text(d.q).toLowerCase()
      return { rows: riders.filter(r => d.id !== undefined ? r.id === d.id : (r.name + ' ' + r.email).toLowerCase().includes(q)).map(riderRow), more: false }
    }, 2],
    member: [d => {
      const r = riders.find(r => r.id === d.id) || fail(404, 'That account is gone.')
      if (d.op !== 'save') return { id: r.id, ...manage(r, d.op, d.active) }
      const email = mail(d.email)
      if (riders.some(x => x !== r && x.email === email)) fail(409, 'Another account has that email.')
      Object.assign(r, { name: named(d.name), email, phone: text(d.phone) || null })
      note('adm', 'Changed a rider’s details', { name: me.name })
      return { id: r.id }
    }, 2],
    logs: [d => {
      const all = logs.filter(l => d.who ? l.who === d.who : (!d.kind || l.kind === d.kind) && (l.city === null || l.city === +d.city)), from = d.before ? all.findIndex(l => l.id === +d.before) + 1 : 0
      return { rows: all.slice(from, from + 50), more: all.length > from + 50, ...(d.who ? { reports: tickets.filter(t => t.who === d.who).length, blocked: blocks.includes(d.who) } : {}) }
    }, 2],
    nets: [() => ({ blocked: blocks.map(who => nets().find(n => n.who === who) || { who, reports: 0, near: null }), busy: nets().filter(n => n.reports > 3 && !blocks.includes(n.who)) }), 2],
    block: [d => {
      if (blocks.includes(d.who)) blocks.splice(blocks.indexOf(d.who), 1)
      if (d.on) blocks.unshift(d.who)
      note('adm', `${d.on ? 'Blocked' : 'Unblocked'} a network`, { name: me.name })
      return { ok: true }
    }, 2]
  }

  return {
    people: [['sam@mail.example', 'Rider', 0], ['alex', 'Admin', 2], ['dana', 'Edmonton inspector', 1], ['omar', 'Calgary inspector', 1]],
    pass: PASS,
    actions: Object.keys(ACTIONS),
    async api(action, data) {
      const [run, need] = ACTIONS[action] || fail(404, 'Not found.')
      if (need === 'rider' ? !me || me.role : need && !me?.role) fail(401, 'Sign in again.')
      if (need > me?.role) fail(403, 'Only the admin can do that.')
      if (need && me.must && !['password', 'newpass', 'everywhere', 'leaveall'].includes(action)) fail(403, 'Choose your own password first.')
      return JSON.parse(JSON.stringify(run(data)))
    }
  }
})()
