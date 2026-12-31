# LRT Reporter

A student project for reporting access and safety problems at Edmonton and Calgary LRT stops. Pick a stop, tap the problem, answer one question.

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

## Main site and demo

The main site is real. Riders report, join, undo, share and look up problems without an account. If they want one, they sign up with a name, email and password, and see their reports on any device. Inspectors (one city each) and the admin sign in with a username, see new reports, mark them seen, sent or fixed, and make QR posters. The admin also adds inspectors, gives out new passwords, reads the logs and blocks networks.

`demo.html` and the Claude artifact play the same page with sample people and reports. They never touch the database.

Nobody watches the site all the time, so "I feel unsafe" always says to call 911. It goes to the top of the staff list, but it sends no text or email.

## Privacy

- IP addresses are never stored, only a scrambled code and a rough city.
- Notes, photos and contact details are only shown to signed-in staff, and removed 30 days after the fix.
- All link and report codes are random; only the database knows what they open.

## Rider accounts

Accounts are optional and separate from staff accounts: other tables, another cookie, another check. We can't send email, so an address is never proven. A report sent before signing in, with the same email, therefore shows only its date and asks "Is it yours?"; the rider needs its report code to add it. "I feel unsafe" reports are never linked to an account. Deleting an account keeps the reports and removes the contact details from them.

## Database

Supabase, connected through Vercel, which sets `POSTGRES_URL`. Every deploy runs `db/setup.js`: it adds what is missing and keeps every code that exists.

To run the site on your computer with a throwaway database: `npm install`, then `npm run dev`.

## Staff accounts

The first accounts come from the `STAFF_SETUP` setting on Vercel, which holds scrambled passwords only. After that the admin adds people on the site. If the admin forgets their password, set `pass` for `admin` in the `staff` table to a new value made with `hash()` from `api/_staff.js`, and `must_change` to true.

Never commit passwords, database addresses or keys.
