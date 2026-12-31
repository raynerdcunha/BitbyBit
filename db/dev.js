// The whole site on this computer with a throwaway database: node db/dev.js
// Practice sign-ins, for this computer only: admin, edmonton or calgary, password practice-only
const http = require('http'), fs = require('fs'), path = require('path')
const { run } = require('../api/_core'), setup = require('./setup'), { hash } = require('../api/_staff')
;(async () => {
  const { PGlite } = await import('@electric-sql/pglite'), pg = new PGlite()
  const db = { query: (q, p) => p || !q.includes(';') ? pg.query(q, p) : pg.exec(q) }
  const pass = await hash('practice-only')
  await setup(db, [['admin', 'Alex', 2, null], ['edmonton', 'Dana', 1, 0], ['calgary', 'Omar', 1, 1]].map(([user, name, role, city]) => ({ user, name, role, city, hash: pass })))
  // Same security headers as the real site, so problems show up here first.
  const headers = require('../vercel.json').headers[0].headers
  http.createServer(async (req, res) => {
    for (const h of headers) res.setHeader(h.key, h.value)
    const u = new URL(req.url, 'http://localhost'), api = u.pathname.match(/^\/api\/(\w+)$/)
    if (api) {
      let body = ''
      for await (const c of req) body += c
      const jar = n => (req.headers.cookie || '').match(new RegExp('(?:^|; )' + n + '=([^;]+)'))?.[1]
      const [status, data, cookie] = await run(db, req.method, api[1], req.method === 'POST' ? JSON.parse(body) : Object.fromEntries(u.searchParams), { ip: 'local', near: 'Edmonton', token: jar('staff'), rider: jar('rider') }, 'dev')
      if (cookie) res.setHeader('Set-Cookie', cookie)
      return res.writeHead(status, { 'Content-Type': 'application/json' }).end(JSON.stringify(data))
    }
    const file = /^\/demo\.(html|js)$/.test(u.pathname) ? u.pathname.slice(1) : /^\/(index\.html|[2-9a-z]{8})?$/.test(u.pathname) ? 'index.html' : null
    if (!file) return res.writeHead(404).end('Not found')
    res.writeHead(200, { 'Content-Type': file === 'demo.js' ? 'text/javascript' : 'text/html', 'Cache-Control': 'no-store' }).end(fs.readFileSync(path.join(__dirname, '..', file)))
  }).listen(5188, '127.0.0.1', () => console.log('http://localhost:5188'))
})()
