# Bill Buddy - private, live hostel expense splitter

Frontend: `index.html` (no build step).
Backend (Vercel serverless functions in `api/`): `auth.js` (sign up, log in, forgot/reset password),
`room.js` (your private ledger), `_lib.js` (database + sessions), `_mail.js` (sends email via Gmail),
`_email.js` (checks that an email address is real).
Storage: Upstash Redis. Email: your own Gmail account (free, no card).

Every person has an account and only ever sees their own ledger.

## 1. Deploy

1. Push this folder to GitHub.
2. vercel.com > **Add New > Project** > import the repo > **Deploy**.
3. Project > **Storage** > create an **Upstash Redis** database (free plan) and connect it to the project.
4. **Settings > Environment Variables**, add:
   - `SESSION_SECRET` = a long random text (40+ characters)
   - `GMAIL_USER` = the Gmail address that will send the emails
   - `GMAIL_APP_PASSWORD` = the 16-character app password (see below)
   - `APP_URL` = your site address, e.g. `https://your-project.vercel.app` (used in reset links)
5. **Deployments > latest > Redeploy**.

## 2. Get the free Gmail app password

1. Use a Gmail account for the app (a separate one like `billbuddy.app@gmail.com` is best).
2. Google Account > **Security** > turn on **2-Step Verification**.
3. Open https://myaccount.google.com/apppasswords, name it "Bill Buddy", click **Create**.
4. Copy the 16 characters into `GMAIL_APP_PASSWORD` (spaces don't matter).

Free Gmail can send about 500 emails per day, far more than a hostel app needs.
If a reset email doesn't arrive, check the spam folder first.

## How email checking works (3 layers, all free)

1. **At signup, before the account is created** (`api/_email.js`): correct format, not a throw-away inbox
   (mailinator, yopmail and similar), no typo of a popular provider (`gmial.com` -> "Did you mean gmail.com?"),
   and the domain must really exist and accept mail (a DNS MX lookup). If DNS is slow, real people are not blocked.
2. **Confirm link:** a mailbox can only be proven real by emailing it, so signup sends a 24-hour, single-use link.
   Until it is clicked, a bar at the bottom says "Confirm your email" with **Resend email** and **Change email**
   (fixes typos). The app works meanwhile.
3. **Ownership:** an email only belongs to an account once its link is clicked, so nobody can block or hijack
   someone else's address by typing it at signup. Password reset works only for confirmed emails.

## How password reset works

"Forgot password?" asks for the account email, then emails a one-hour, single-use link.
The link opens the site on a "choose a new password" screen. The email also shows the username.
The page never reveals whether an email has an account.

## Security notes

- Passwords are stored only as a salted scrypt hash.
- Login cookie is HttpOnly + SameSite and lasts 30 days.
- Wrong-password, signup, resend and reset requests are rate limited.
- The disposable-inbox list is a short built-in list, not every one that exists.

## Run locally (optional)

```
npm i -g vercel
npm install
vercel link
vercel env pull .env.local
vercel dev
```
