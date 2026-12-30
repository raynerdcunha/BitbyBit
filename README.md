# LRT Reporter

A demo for reporting access and safety problems at Edmonton and Calgary LRT stops. Pick a stop, tap the problem, answer one question.

- **Site:** https://lrt-reporter.vercel.app
- **Guided demo:** https://lrt-reporter.vercel.app/demo.html

## Files

| File | What it is |
|---|---|
| `index.html` | The whole site: page, styles, maps and code. No build step. |
| `demo.html` | Plays the main story with captions |
| `check.js` | Quick check of the page before each deploy: `node check.js` |
| `vercel.json` | Security headers and short links for Vercel |
| `api/` | The server: looks up codes, takes reports, limits guessing |
| `db/` | Tables, setup and tests: `npm test` |

## What works and what doesn't yet

Real, stored in the database: reports, joining and undoing them, checking a report by its code, and every QR and share link. All codes are random letters and numbers made by the server, so only the database knows what they open.

Still a demo: staff sign-in, marking reports as seen or fixed, inspectors, logs, blocking, and photos or contact details. These stay in one browser tab. "I feel unsafe" reports are saved but nobody is told, so the page says to call 911.

`demo.html` and the Claude artifact use sample data and never touch the database.

## Database

Supabase, connected through Vercel, which sets `POSTGRES_URL`. Every deploy runs `db/setup.js`: it adds what is missing and keeps every code that exists.

To run the site on your computer with a throwaway database: `npm install`, then `npm run dev`.

Never commit database addresses or keys. Staff sign-in must be real before staff can change anything on the server.
