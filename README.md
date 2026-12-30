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
| `vercel.json` | Security headers for Vercel |

To run it on your computer: `npx serve`, then open the address it shows.

## What works and what doesn't yet

Maps, reporting, sharing, QR codes and the rider, inspector and admin pages all work in the browser. There is no server yet, so:

- reports stay in one browser tab and reach nobody
- accounts, IP addresses and reset emails are samples
- link codes are worked out in the page

A server (Supabase is the plan) should store the reports, handle sign-in and roles, and make, store and look up the link and report codes.
