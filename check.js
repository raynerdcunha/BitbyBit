// Checks the page before every deploy: run "node check.js". The random codes are checked by "npm test".
const fs = require('fs'), assert = require('assert')
const s = fs.readFileSync(__dirname + '/index.html', 'utf8')
new Function(s.slice(s.indexOf('<script>') + 8, s.lastIndexOf('</script>')))
assert(!/location\.hash|SITE\+'#/.test(s), 'no # in links')
const places = require('./db/places'), site = s.match(/const SITE='(.*?)'/)[1]
assert.equal(new Set(places.map(String)).size, places.length)
assert(!places.some(p => p[2] === 4), '"I feel unsafe" must never have a link')
const qrBits = new Function(s.slice(s.indexOf('const qrBits='), s.indexOf('const qrSvg=')) + '\nreturn qrBits')()
assert.equal(qrBits(site + 'abcd2345').length, 37)
console.log(places.length + ' places OK')
