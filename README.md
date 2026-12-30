# LRT Reporter

A demo for reporting access and safety problems at Edmonton and Calgary LRT stops. Pick a stop, tap the problem, answer one question.

- **Site:** https://lrt-reporter.vercel.app
- **Guided demo:** https://lrt-reporter.vercel.app/demo.html

## Files

| File | What it is |
|---|---|
| `index.html` | The whole site: page, styles, maps and code. No build step. |
| `demo.html` | Plays the main story with captions |
| `check.js` | Checks every QR and share link: `node check.js` |
| `vercel.json` | Security headers and short links for Vercel |
| `api/` | The server: looks up codes, takes reports, limits guessing |
| `db/` | Tables, setup and tests: `npm test` |

To run it on your computer: `npx serve`, then open the address it shows.

## What works and what doesn't yet

Maps, reporting, sharing, QR codes and the rider, inspector and admin pages all work in the browser.

The server is written and tested but has no database yet, so the page doesn't use it. Until then reports stay in one browser tab and reach nobody, accounts and IP addresses are samples, and link codes are worked out in the page.

## Connecting the database

1. Add Supabase to the Vercel project, which sets `POSTGRES_URL`.
2. Run `npm run setup` with that variable set. It makes the tables and a random code for every stop and problem.

Never commit database addresses or keys. Staff sign-in must be real before staff can change anything on the server.
