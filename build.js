// Copies only the files visitors may open into public/, and stops the deploy if anything else is in there.
const fs = require('fs'), FILES = ['index.html', 'demo.html', 'demo.js', 'og.jpg', 'icon.png']
fs.mkdirSync('public', { recursive: true })
for (const f of FILES) fs.copyFileSync(f, 'public/' + f)
fs.copyFileSync('index.html', 'public/404.html')
const extra = fs.readdirSync('public', { recursive: true }).filter(f => ![...FILES, '404.html'].includes(f))
if (extra.length) throw Error('These must not be public: ' + extra.join(', '))
console.log('public: ' + FILES.join(', '))
