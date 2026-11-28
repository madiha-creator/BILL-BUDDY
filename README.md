# Bill Buddy - private, live hostel expense splitter

# Bill Buddy

## Demo login for judges

**Live app:** https://bill-buddy-virid.vercel.app

| | |
|---|---|
| **Username** | `MADE` |
| **Password** | `1234567890-Mm` |

1. Open the live app and press **Log in** (not Sign up).
2. Enter the username and password above. The username is not case-sensitive.
3. Press the **SAMPLE** key on the keyboard to load example roommates and bills, then explore Expenses, Settlement and Export.

This is a shared demo account for judging. Other people can create their own accounts, which stay completely private.

---

**A private, live hostel expense splitter.** Roommates log shared bills in PKR, and Bill Buddy works out who owes
whom using the **fewest possible transfers**. Every person has their own account, and nobody can see anyone
else's data.

Built with plain HTML/CSS/JavaScript, Vercel serverless functions, Upstash Redis and Gmail (via Nodemailer).
No framework and no build step.

---

## Features

### Splitting expenses
| Feature | What it does |
|---|---|
| Roommates | Add and remove roommates. Someone who has paid a bill can only be removed after those bills are deleted |
| Expenses | Title, category (Electricity/WAPDA, Internet, Groceries, Water/Gas, Rent, Other), amount in PKR, who paid, and date |
| Overview | Total spent, average share per person, number of bills, and the highest expense |
| Ledger | Every bill, newest first, with a delete button |
| Smart settlement | Net balance = paid - share. The largest debtor pays the largest creditor until everyone is square, so the number of transfers stays minimal |
| Charts and export | Spend-by-category chart, a WhatsApp-ready summary you can copy in one tap, and a CSV download that opens in Excel |
| Sample data and reset | Load 4 roommates and 7 bills to try the app, or clear everything |
| Light and dark theme | One toggle in the top bar, remembered by the browser |
| 3D keyboard | The home screen is a keyboard: press a key to open Roommates, Expenses, Settlement or Export |

**Exact maths.** Money is stored as whole paisa (integers), never decimals. When a total does not divide evenly,
the leftover paisa go one each to the first roommates, so shares always add up to the exact total.

### Accounts and privacy
- Sign up and log in with a username, an email and a password
- **Every account has its own private ledger.** The server picks the ledger from the login cookie, never from
  anything the browser sends, so one user cannot read or change another user's data
- Log in on any device and see the same data. The app checks for changes every 8 seconds
- Log out from the top bar

### Email
- **Basic email checks at signup**: a bad format, a common typo of a big provider, a temporary inbox, or a domain that cannot receive mail is refused before any account is created (details below)
- **Confirm-your-email link** sent at signup (valid 24 hours, single use)
- **Resend** and **Change email** (to fix a typo) from a popup, plus a "Confirm email" button in the top bar until it is done
- **Forgot password** with a reset link (valid 1 hour, single use), available for confirmed emails
- The reset email also shows the username, in case that was forgotten too

---

## Email validation

An email address is checked in three layers.

**1. Before the account is created.** If the check fails, an error is shown, no account is saved and no email is sent.
Four free checks run, all inside the server (no paid verification service):

| Check | Example | Message shown |
|---|---|---|
| Basic format (something@domain.ext, no spaces) | `madeha@gmail`, `a@@b.com` | Enter a valid email address |
| Common typos of big providers (a built-in list of 18 typos of Gmail, Yahoo, Hotmail, Outlook and iCloud) | `madeha@gmial.com`, `gmail.con`, `yahooo.com`, `outlok.com` | Did you mean madeha@gmail.com? |
| Temporary / disposable inboxes (a built-in list of 25, such as mailinator and yopmail) | `anyone@mailinator.com` | Please use a real email address, not a temporary inbox |
| The domain must exist and accept mail (DNS MX lookup) | `madeha@some-domain-that-does-not-exist.com` | "domain" can't receive email. Check the spelling after the @ |

Real addresses such as `yahoo.co.uk`, `mail.com`, company and university domains pass as normal. If the DNS lookup is
slow or fails, the person is let through, so real users are never blocked by a network hiccup.

**2. Confirm link.** Only emailing a mailbox can prove it is real, so signup sends a confirm link (valid 24 hours,
single use). The app works normally until it is clicked.

**3. Ownership.** An email belongs to an account only after its link is clicked. Nobody can block or hijack someone
else's address by typing it at signup, and password reset only works for confirmed emails.

### Password reset
1. **Forgot password?** on the login screen, then enter the confirmed email
2. An email arrives with a one-hour, single-use link
3. The link opens a "choose a new password" screen, and the user is logged in afterwards
4. The site answers the same way whether or not the email has an account, so nobody can discover who is registered

---

## Tech stack

| Part | Technology |
|---|---|
| Frontend | Plain HTML, CSS and JavaScript in a single `index.html` |
| Backend | Vercel Serverless Functions (Node.js, ES modules) in `api/` |
| Database | Upstash Redis (key-value store) |
| Email | Nodemailer sending through Gmail SMTP with an App Password (about 500 emails per day on free Gmail) |
| Passwords | Node `crypto.scrypt` (built in) |
| Sessions | Signed HMAC-SHA256 cookie |

Only two npm packages are used: `@upstash/redis` and `nodemailer`.

---

## Project structure

```
bill-buddy/
├── index.html        the whole frontend: UI, keyboard, login screen, charts, export
├── api/
│   ├── auth.js       sign up, log in/out, confirm email, resend, change email, forgot/reset password
│   ├── room.js       the private ledger (roommates and expenses)
│   ├── _lib.js       Redis connection, errors, signed login cookies
│   ├── _mail.js      sends email through Gmail
│   └── _email.js     email validation
├── package.json
└── vercel.json       no-cache headers for the API
```
Files starting with `_` inside `api/` are helpers and are not exposed as public URLs.

---

## How it works

```
Browser (index.html)
   │  /api/auth   login, signup, email actions
   │  /api/room   read and change your ledger
   ▼
Serverless functions (api/*.js)
   │  check the login cookie, validate every input, apply the change
   ├──────────► Upstash Redis   users, ledgers, tokens, rate limits
   └──────────► Gmail SMTP      confirm and reset emails
```

### API
| Endpoint | Purpose |
|---|---|
| `GET /api/auth` | Who is logged in, and whether the email is confirmed |
| `POST /api/auth` `signup` / `login` / `logout` | Create an account, start or end a session |
| `POST /api/auth` `verify` | Confirm an email from its link |
| `POST /api/auth` `resend` / `changeEmail` | Send the confirm link again, or to a corrected address |
| `POST /api/auth` `forgot` / `reset` | Email a reset link, then set a new password |
| `GET /api/room?v=N` | Your ledger, or `{same:true}` if nothing changed since version `N` |
| `POST /api/room` | `addRoommate`, `removeRoommate`, `addExpense`, `deleteExpense`, `sample`, `reset` |

Every `/api/room` call needs a valid login cookie, otherwise it answers `401`.

### Safe live sync
Each ledger carries a version number, and every save is a compare-and-set (a small Lua script in Redis). It only saves
if nobody changed the ledger since it was read, otherwise it re-reads and retries. Two devices adding a bill at the same
moment cannot overwrite each other.

---

## Data (Upstash Redis)

| Key | Holds | Lifetime |
|---|---|---|
| `bb:user:<username>` | salt, password hash, email, confirmed yes/no, pending email, created time | permanent |
| `bb:email:<email>` | which username owns this email (confirmed emails only) | permanent |
| `bb:ledger:<username>` | that user's roommates, expenses, version and next id | 180 days after the last change |
| `bb:reset:<token hash>` | username for a password-reset link | 1 hour |
| `bb:verify:<token hash>` | username and email for a confirm link | 24 hours |
| `bb:rl:...` | rate-limit counters | 15 minutes to 1 hour |

Reset and confirm tokens are stored only as a SHA-256 hash and are deleted the moment they are used.

---

## Security

- Passwords are never stored, only a random salt and a scrypt hash
- The login cookie is HttpOnly, SameSite=Lax, Secure on https, signed with HMAC-SHA256, and valid for 30 days
- Login always runs the hashing step, so response time does not reveal whether a username exists
- State-changing requests must be JSON, and every input is validated on the server
  (limits: 30 roommates and 1000 expenses per account, amounts up to Rs. 100,000,000)
- Text from users is escaped before it is shown on the page
- Rate limits: signups 10 per hour per network; logins 40 per 15 minutes per network and 8 wrong passwords per
  15 minutes per username; password-reset requests 8 per hour per network and 3 per hour per email; confirm emails
  5 per hour per account

---

## Limitations

- The app can be used before the email is confirmed; only password reset needs a confirmed email
- The typo check only knows its built-in list of 18 common typos, and the disposable-inbox list is short, so a different typo of a provider (or a lesser-known temporary inbox) passes the signup check if its domain accepts mail. Only the confirm link proves that a mailbox really exists, for example `qwerty12345@gmail.com` cannot be told apart from a real address until the link is clicked
  without emailing it, so only the confirm link proves it. The typo check is a spelling check, and the disposable-inbox
  list is short, not complete
- An account whose email was never confirmed cannot reset its password
- Changing a password does not log out other devices; their login ends after 30 days
- Each account has one private ledger. Sharing a ledger between several accounts is not built in
