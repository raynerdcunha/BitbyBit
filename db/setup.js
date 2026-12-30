// Creates the tables, gives every stop and problem a random code, and adds the first staff accounts from STAFF_SETUP.
// Safe to run again: codes and accounts that exist are kept.
const { random } = require('../api/_core'), places = require('./places'), { tidy } = require('../api/_staff')
const setup = async (db, people = []) => {
  await db.query(require('fs').readFileSync(__dirname + '/schema.sql', 'utf8'))
  await db.query('insert into links (code, stop, platform, issue) select * from unnest($1::text[], $2::text[], $3::smallint[], $4::smallint[]) on conflict (stop, platform, issue) do nothing', [places.map(random), ...[0, 1, 2].map(i => places.map(p => p[i]))])
  for (const p of people) await db.query('insert into staff (username, name, role, city, pass) values ($1, $2, $3, $4, $5) on conflict do nothing', [p.user, p.name, p.role, p.city, p.hash])
  await tidy(db)
}
module.exports = setup
if (require.main === module) (async () => {
  const url = process.env.POSTGRES_URL_NON_POOLING || process.env.POSTGRES_URL
  if (!url) return console.log('No database connected, skipping setup')
  const { Client } = require('pg'), db = new Client(require('../api/_connect')(url))
  await db.connect()
  await setup(db, JSON.parse(process.env.STAFF_SETUP || '[]'))
  console.log((await db.query('select count(*)::int n from links')).rows[0].n + ' codes ready')
  console.log((await db.query('select count(*)::int n from staff')).rows[0].n + ' staff accounts ready')
  await db.end()
})().catch(e => { console.error('Setup failed:', e.code || '', e.message); process.exit(1) })
