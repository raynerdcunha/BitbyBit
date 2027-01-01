# LRT Reporter

A student project for reporting access and safety problems at Edmonton and Calgary LRT stops. Pick a stop, tap the problem, answer one question.

- **Site:** https://lrt-reporter.vercel.app
- **Guided demo:** https://lrt-reporter.vercel.app/demo.html

## Files

| File | What it is |
|---|---|
| `index.html` | The whole site: page, styles, maps and code. No build step. |
| `demo.html` | Plays the main story with captions |
| `demo.js` | Sample people and pretend rules, answering the same calls as the server. Only the demo and the Claude artifact load it |
| `check.js` | Quick check of the page before each deploy: `node check.js` |
| `build.js` | Copies only the public pages into `public/` and stops the deploy if anything else is there |
| `vercel.json` | Security headers and short links for Vercel |
| `api/` | The server. `_core.js` takes reports and checks every request, `_staff.js` staff sign-in and handling reports, `_riders.js` rider accounts, `_admin.js` people, log and blocking |
| `db/` | Tables, setup and tests: `npm test` |

## Main site and demo

The main site is real. Riders report, join, undo, share and look up problems without an account. A shared link or QR code opens that problem with its progress, and anyone can follow it from their own device.  If they want one, they sign up with a name, email and password, and see their reports on any device. Inspectors (one city each) and the admin sign in with a username, see new reports in order of priority, and make QR posters.

A new report waits in a pool for its city. An inspector presses "I'll take it", or the admin assigns it to someone, who then accepts it. After that only that person and the admin can send a crew, mark it fixed or give it back. Staff always see who has a report; riders never do. When an inspector is turned off or moved to the other city, their open reports go back to the pool.

The admin also adds and edits inspectors and riders, gives out new passwords, reads the log and blocks networks. The city switch filters everything that belongs to a city; riders, blocked networks and the admin's own entries belong to both.

`demo.html` and the Claude artifact play the same page with sample people and reports from `demo.js`. They never touch the database, and the main site never loads that file. The artifact needs both `index.html` and `demo.js`.

Nobody watches the site all the time, so "I feel unsafe" always says to call 911. It goes to the top of the staff list, but it sends no text or email.

## Privacy

- IP addresses are never stored, only a scrambled code and a rough city.
- Reports and wrong codes are counted per device for ten minutes, with ten times as much for the whole network, so a shared Wi-Fi works and spam still stops. The device is a random cookie that goes when the browser closes; only a scrambled form is stored.
- The picture of a stop shows an inspector or a crew for open problems. It never shows "I feel unsafe" reports, and the security guard is always there.
- Notes, photos and contact details are only shown to signed-in staff, and removed 30 days after the fix.
- The log says what happened, who did it, and the scrambled network code and rough city. It is never deleted. It never holds an IP address, a password or what someone typed, and "I feel unsafe" is logged without a name or code.
- All link and report codes are random; only the database knows what they open.

## Rider accounts

Accounts are optional and separate from staff accounts: other tables, another cookie, another check. We can't send email, so an address is never proven. A report sent before signing in, with the same email, therefore shows only its date and asks "Is it yours?"; the rider needs its report code to add it. "I feel unsafe" reports are never linked to an account. Deleting an account keeps the reports and removes the contact details from them. A rider who forgets the password asks the admin for a new one.

## Signing in

A sign-in lasts 48 hours, for staff and riders. The page asks the server who is signed in every time it loads and keeps no copy of reports, people or the log in the browser. Colour, step-free, Easy view and night belong to the account; without an account they stay on the device, like the report codes. "Sign out of all devices" ends every sign-in of that account.

## Database

Supabase, connected through Vercel, which sets `POSTGRES_URL`. Every deploy runs `db/setup.js`: it adds what is missing and keeps every code that exists.

To run the site on your computer with a throwaway database: `npm install`, then `npm run dev`.

## Staff accounts

The first accounts come from the `STAFF_SETUP` setting on Vercel, which holds scrambled passwords only. After that the admin adds people on the site. If the admin forgets their password, set `pass` for `admin` in the `staff` table to a new value made with `hash()` from `api/_staff.js`, and `must_change` to true.

Never commit passwords, database addresses or keys.
