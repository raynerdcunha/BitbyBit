// Creates the tables and gives every stop and problem a random code. Safe to run again: codes that exist are kept.
const { random } = require('../api/_core'), places = require('./places')
const setup = async db => {
  await db.query(require('fs').readFileSync(__dirname + '/schema.sql', 'utf8'))
  await db.query('insert into links (code, stop, platform, issue) select * from unnest($1::text[], $2::text[], $3::smallint[], $4::smallint[]) on conflict (stop, platform, issue) do nothing', [places.map(random), ...[0, 1, 2].map(i => places.map(p => p[i]))])
}
module.exports = setup
if (require.main === module) (async () => {
  const url = process.env.POSTGRES_URL_NON_POOLING || process.env.POSTGRES_URL
  if (!url) return console.log('No database connected, skipping setup')
  const { Client } = require('pg'), db = new Client(require('../api/_connect')(url))
  await db.connect()
  await setup(db)
  console.log((await db.query('select count(*)::int n from links')).rows[0].n + ' codes ready')
  await db.end()
})().catch(e => { console.error('Setup failed:', e.code || '', e.message); process.exit(1) })
