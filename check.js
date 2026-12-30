// Checks every stop link and share link: run "node check.js".
const fs = require('fs'), assert = require('assert')
const s = fs.readFileSync(__dirname + '/index.html', 'utf8')
new Function(s.slice(s.indexOf('<script>') + 8, s.lastIndexOf('</script>')))
const cut = (a, b) => s.slice(s.indexOf(a), s.indexOf(b)), location = { hash: '', pathname: '/' }
const X = new Function('location', 'esc', cut('const AB=', 'const S={c:0') + cut('const RED=', 'const YN=') + cut('const SITE=', 'const qrSvg=') + '\nreturn{ST,plats,shareUrl,stopUrl,SITE,hashStop,qrBits,tix}')(location, x => x)
const rewrite = require('./vercel.json').rewrites[0].source
const seen = new Set()
const check = (url, s, p, i) => {
  assert(!seen.has(url), 'two links are the same: ' + url)
  seen.add(url)
  assert(!url.includes('#'), 'no # in links: ' + url)
  location.pathname = '/' + url.slice(X.SITE.length)
  assert.match(location.pathname, new RegExp('^' + rewrite.replace(':code', '') + '$'))
  const h = X.hashStop()
  assert(h && h.s === s && h.p === p && h.i === i, 'wrong place: ' + url)
  assert.equal(X.qrBits(url).length, 37)
}
for (const t of Object.values(X.ST)) {
  check(X.stopUrl(t), t.id, 0, null)
  X.plats(t).forEach((P, p) => { for (const i of [0, 1, 2, 3, 5, 6]) if (i !== 2 || P.g !== 'street') check(X.shareUrl({ s: t.id, p, i }), t.id, p, i) })
}
const opens = path => (location.pathname = '/' + path, !!X.hashStop())
assert(!opens(X.shareUrl({ s: '0Corona', p: 0, i: 4 }).slice(X.SITE.length)), '"I feel unsafe" must never have a link')
for (const h of ['', 'index.html', 'demo.html', 'e-corona', 'constructor']) assert(!opens(h), h + ' should open nothing')
assert.match(X.tix(), /^[2-9A-Z]{4}-[2-9A-Z]{4}$/)
assert(!/claude\.ai\/artifact/.test(s), 'old address left in the page')
console.log(seen.size + ' links OK')
