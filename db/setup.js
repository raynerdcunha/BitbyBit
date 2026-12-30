// Creates the tables and gives every stop and problem a random code. Safe to run again: codes that exist are kept.
const { random } = require('../api/_core'), places = require('./places')
const setup = async db => {
  await db.query(require('fs').readFileSync(__dirname + '/schema.sql', 'utf8'))
  for (const p of places) await db.query('insert into links (code, stop, platform, issue) values ($1, $2, $3, $4) on conflict (stop, platform, issue) do nothing', [random(), ...p])
}
module.exports = setup
if (require.main === module) (async () => {
  const { Client } = require('pg'), db = new Client({ connectionString: process.env.POSTGRES_URL_NON_POOLING || process.env.POSTGRES_URL })
  await db.connect()
  await setup(db)
  console.log((await db.query('select count(*)::int n from links')).rows[0].n + ' codes ready')
  await db.end()
})()
