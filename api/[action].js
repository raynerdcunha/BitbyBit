const { Pool } = require('pg')
const { run } = require('./_core'), connect = require('./_connect')
const url = process.env.POSTGRES_URL
let pool

module.exports = async (req, res) => {
  res.setHeader('Cache-Control', 'no-store')
  if (!url) return res.status(503).json({ error: 'The database is not connected yet.' })
  pool ||= new Pool({ ...connect(url), max: 3, connectionTimeoutMillis: 6000 })
  let body
  try { body = req.method === 'POST' ? req.body : req.query } catch { return res.status(400).json({ error: 'That is not valid JSON.' }) }
  let near = ''
  try { near = decodeURIComponent(req.headers['x-vercel-ip-city'] || '') } catch {}
  const from = { ip: String(req.headers['x-real-ip'] || ''), near, token: req.cookies.staff, rider: req.cookies.rider, device: req.cookies.device }
  const [status, data, cookie] = await run(pool, req.method, req.query.action, body, from, url)
  if (cookie) res.setHeader('Set-Cookie', cookie)
  res.status(status).json(data)
}
