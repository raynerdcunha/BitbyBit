// Reads the stops out of index.html, so the site and the database can't disagree.
const s = require('fs').readFileSync(__dirname + '/../index.html', 'utf8')
const { ST, plats } = new Function('esc', s.slice(s.indexOf('const RED='), s.indexOf('const YN=')) + '\nreturn { ST, plats }')(x => x)
module.exports = Object.values(ST).flatMap(t => [
  [t.id, 0, null],
  ...plats(t).flatMap((P, p) => [0, 1, 2, 3, 5, 6].filter(i => i !== 2 || P.g !== 'street').map(i => [t.id, p, i]))
])
