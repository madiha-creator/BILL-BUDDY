// Extra email validation, all free and local (no paid "email verification" service):
//   1. format check
//   2. blocks common throw-away / disposable inboxes
//   3. catches typos of popular providers (gmial.com -> gmail.com)
//   4. checks the domain really exists and can receive mail (DNS MX lookup)
// Nothing can prove a *mailbox* exists except actually emailing it, so signup also sends a confirm link.

import dns from "node:dns/promises";
import { HttpError } from "./_lib.js";

export const EMAIL_RE = /^[^\s@]{1,64}@[^\s@]{1,255}\.[^\s@]{2,}$/;

const DISPOSABLE = new Set([
  "mailinator.com", "guerrillamail.com", "guerrillamail.net", "guerrillamail.org", "sharklasers.com", "10minutemail.com",
  "tempmail.com", "temp-mail.org", "tempmailo.com", "yopmail.com", "trashmail.com", "getnada.com", "dispostable.com",
  "throwawaymail.com", "maildrop.cc", "fakeinbox.com", "mintemail.com", "mailnesia.com", "emailondeck.com", "moakt.com",
  "mohmal.com", "mailcatch.com", "spamgourmet.com", "burnermail.io", "tempinbox.com",
]);

const TYPOS = {
  "gmial.com": "gmail.com", "gmai.com": "gmail.com", "gamil.com": "gmail.com", "gnail.com": "gmail.com",
  "gmail.co": "gmail.com", "gmail.con": "gmail.com", "gmaill.com": "gmail.com", "gmail.cm": "gmail.com",
  "hotmial.com": "hotmail.com", "hotmal.com": "hotmail.com", "hotmail.con": "hotmail.com",
  "yaho.com": "yahoo.com", "yahooo.com": "yahoo.com", "yahoo.con": "yahoo.com",
  "outlok.com": "outlook.com", "outlook.con": "outlook.com", "iclod.com": "icloud.com", "icloud.con": "icloud.com",
};

const withTimeout = (p, ms) =>
  Promise.race([p, new Promise((_, rej) => setTimeout(() => rej(Object.assign(new Error("timeout"), { code: "ETIMEOUT" })), ms))]);

const NOT_FOUND = ["ENODATA", "ENOTFOUND"];

// true  = domain can receive mail (or we couldn't tell, so we don't block real people)
// false = domain definitely doesn't exist / doesn't accept mail
export async function domainCanReceiveMail(domain) {
  try {
    const mx = await withTimeout(dns.resolveMx(domain), 3000);
    if (mx && mx.length) return !mx.every((m) => m.exchange === "" || m.exchange === "."); // "null MX" = no mail accepted
  } catch (e) {
    if (!NOT_FOUND.includes(e.code)) return true; // DNS hiccup: fail open
  }
  try {
    const a = await withTimeout(dns.resolve4(domain), 3000); // no MX record: mail falls back to the A record
    return a.length > 0;
  } catch (e) {
    return !NOT_FOUND.includes(e.code);
  }
}

export async function checkEmail(email) {
  if (!EMAIL_RE.test(email) || email.length > 254) throw new HttpError(400, "Enter a valid email address");
  const domain = email.split("@")[1];
  if (TYPOS[domain]) throw new HttpError(400, `Did you mean ${email.split("@")[0]}@${TYPOS[domain]}?`);
  if (DISPOSABLE.has(domain)) throw new HttpError(400, "Please use a real email address, not a temporary inbox");
  if (!(await domainCanReceiveMail(domain))) throw new HttpError(400, `"${domain}" can't receive email. Check the spelling after the @`);
}
