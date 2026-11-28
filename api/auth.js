// Accounts: sign up, log in/out, confirm email, forgot/reset password.
//   GET  /api/auth                                  -> { user, verified, email } or { user:null }
//   POST /api/auth { action, ... }:
//     signup       { username, email, password }    -> { user, verified, email }   (also emails a confirm link)
//     login        { username, password }           -> { user, verified, email }
//     logout                                        -> { ok }
//     verify       { token }                        -> { ok }       (opened from the confirm link, no login needed)
//     resend                                        -> { ok }       (logged in: send the confirm link again)
//     changeEmail  { email }                        -> { email, verified }  (logged in: fix a typo, sends a new link)
//     forgot       { email }                        -> { ok }       (emails a reset link; only for CONFIRMED emails)
//     reset        { token, password }              -> { user, verified, email }
//
// Passwords are never stored: only a random salt + a scrypt hash.
// An email only becomes "owned" by an account once its confirm link is clicked, so nobody can
// block or hijack someone else's address by typing it at signup.

import crypto from "node:crypto";
import { promisify } from "node:util";
import { redis, HttpError, needRedis, makeSession, readUser, setSessionCookie, SESSION_SECONDS, requireJson, parseBody, clientIp } from "./_lib.js";
import { sendMail, needMail } from "./_mail.js";
import { checkEmail, EMAIL_RE } from "./_email.js";

const scrypt = promisify(crypto.scrypt);
const USER_RE = /^[a-z0-9._-]{3,20}$/;
const userKey = (u) => `bb:user:${u}`;
const emailKey = (e) => `bb:email:${e}`; // exists only for CONFIRMED emails
const sha = (t) => crypto.createHash("sha256").update(t).digest("hex");
const resetKey = (t) => `bb:reset:${sha(t)}`;
const verifyKey = (t) => `bb:verify:${sha(t)}`;
const DUMMY_SALT = Buffer.alloc(16, 1);
const RESET_SECONDS = 60 * 60; // reset links work for 1 hour
const VERIFY_SECONDS = 60 * 60 * 24; // confirm links work for 24 hours

const info = (rec) => ({ verified: !!rec.verified, email: rec.pending || rec.email || "" });
const baseUrl = (req) => (process.env.APP_URL || `https://${req.headers.host}`).replace(/\/$/, "");
const badToken = (t) => typeof t !== "string" || t.length < 20 || t.length > 100;

async function hit(key, windowSeconds) {
  const n = await redis.incr(key);
  if (n === 1) await redis.expire(key, windowSeconds);
  return n;
}

function checkPassword(password) {
  if (password.length < 8) throw new HttpError(400, "Password must be at least 8 characters");
  if (password.length > 200) throw new HttpError(400, "Password is too long");
}

async function hashPassword(password) {
  const salt = crypto.randomBytes(16);
  const hash = await scrypt(password, salt, 64);
  return { salt: salt.toString("hex"), hash: hash.toString("hex") };
}

async function sendVerification(username, email, req) {
  needMail();
  if ((await hit(`bb:rl:verify:${username}`, 3600)) > 5) throw new HttpError(429, "Too many emails sent. Try again in an hour.");
  const token = crypto.randomBytes(32).toString("base64url");
  await redis.set(verifyKey(token), { u: username, e: email }, { ex: VERIFY_SECONDS });
  const link = `${baseUrl(req)}/?verify=${token}`;
  try {
    await sendMail({
      to: email,
      subject: "Confirm your email for Bill Buddy",
      text: `Hi ${username},\n\nPlease confirm your email address by opening this link (valid for 24 hours):\n${link}\n\nConfirming lets you reset your password if you ever forget it.\n\nIf you didn't create a Bill Buddy account, you can ignore this email.\n\nBill Buddy`,
      html: `<p>Hi <b>${username}</b>,</p><p><a href="${link}">Click here to confirm your email address</a> (valid for 24 hours).</p><p>Confirming lets you reset your password if you ever forget it.</p><p style="color:#666">If you didn't create a Bill Buddy account, you can ignore this email.</p>`,
    });
  } catch (err) {
    console.error("mail failed", err && err.message);
    throw new HttpError(502, "Couldn't send the email right now. Try again later.");
  }
}

async function signup(username, email, password, ip, req) {
  if (!USER_RE.test(username)) throw new HttpError(400, "Username: 3-20 letters, numbers, dot, dash or underscore");
  await checkEmail(email);
  checkPassword(password);
  if (await redis.get(emailKey(email))) throw new HttpError(409, "That email already has an account. Use Forgot password if needed.");
  if ((await hit(`bb:rl:signup:${ip}`, 3600)) > 10) throw new HttpError(429, "Too many new accounts from this network. Try later.");
  const rec = { ...(await hashPassword(password)), email: null, verified: false, pending: email, created: Date.now() };
  if (!(await redis.set(userKey(username), rec, { nx: true }))) throw new HttpError(409, "That username is taken, try another");
  try { await sendVerification(username, email, req); }
  catch (e) { console.error("signup: confirm email not sent:", e.message); } // account still works; user can tap Resend
  return rec;
}

async function login(username, password, ip) {
  if ((await hit(`bb:rl:ip:${ip}`, 900)) > 40) throw new HttpError(429, "Too many attempts. Wait a few minutes.");
  const failKey = `bb:rl:fail:${username}`;
  if (Number((await redis.get(failKey)) || 0) >= 8) throw new HttpError(429, "Too many wrong attempts. Wait 15 minutes.");
  const rec = USER_RE.test(username) ? await redis.get(userKey(username)) : null;
  // always run scrypt so response time doesn't reveal whether a username exists
  const salt = rec ? Buffer.from(rec.salt, "hex") : DUMMY_SALT;
  const hash = await scrypt(password.slice(0, 200), salt, 64);
  const ok = rec && crypto.timingSafeEqual(hash, Buffer.from(rec.hash, "hex"));
  if (!ok) {
    await hit(failKey, 900);
    throw new HttpError(401, "Wrong username or password");
  }
  await redis.del(failKey);
  return rec;
}

async function verify(token) {
  const bad = new HttpError(400, "This confirmation link is invalid or expired. Log in and tap Resend.");
  if (badToken(token)) throw bad;
  const rec = await redis.getdel(verifyKey(token)); // single use
  if (!rec || !rec.u || !rec.e) throw bad;
  const user = await redis.get(userKey(rec.u));
  if (!user || user.pending !== rec.e) throw bad; // account gone, or email changed since this link was sent
  if (!(await redis.set(emailKey(rec.e), { u: rec.u }, { nx: true }))) {
    const owner = await redis.get(emailKey(rec.e));
    if (!owner || owner.u !== rec.u) throw new HttpError(409, "This email is already confirmed on another account.");
  }
  if (user.email && user.email !== rec.e) { // they switched email: free the old one
    const old = await redis.get(emailKey(user.email));
    if (old && old.u === rec.u) await redis.del(emailKey(user.email));
  }
  await redis.set(userKey(rec.u), { ...user, email: rec.e, verified: true, pending: null });
}

async function resend(username, req) {
  const user = await redis.get(userKey(username));
  if (!user) throw new HttpError(401, "Please log in");
  const target = user.pending || (!user.verified && user.email);
  if (!target) throw new HttpError(400, "Your email is already confirmed");
  if (!user.pending) await redis.set(userKey(username), { ...user, pending: target });
  await sendVerification(username, target, req);
}

async function changeEmail(username, email, req) {
  const user = await redis.get(userKey(username));
  if (!user) throw new HttpError(401, "Please log in");
  await checkEmail(email);
  const owner = await redis.get(emailKey(email));
  if (owner && owner.u !== username) throw new HttpError(409, "That email already has an account.");
  if (owner && owner.u === username && user.verified && user.email === email) throw new HttpError(400, "That email is already confirmed on your account");
  await sendVerification(username, email, req);
  await redis.set(userKey(username), { ...user, pending: email });
  return { email, verified: !!user.verified };
}

// Always answers the same way, whether or not the email has an account.
async function forgot(email, req, ip) {
  if (!EMAIL_RE.test(email) || email.length > 254) throw new HttpError(400, "Enter a valid email address");
  needMail();
  if ((await hit(`bb:rl:forgot:ip:${ip}`, 3600)) > 8) throw new HttpError(429, "Too many requests. Try again later.");
  if ((await hit(`bb:rl:forgot:mail:${email}`, 3600)) > 3) throw new HttpError(429, "Too many requests for this email. Try again in an hour.");
  const rec = await redis.get(emailKey(email)); // only confirmed emails are listed here
  if (!rec || !rec.u) return;
  const token = crypto.randomBytes(32).toString("base64url");
  await redis.set(resetKey(token), { u: rec.u }, { ex: RESET_SECONDS });
  const link = `${baseUrl(req)}/?reset=${token}`;
  try {
    await sendMail({
      to: email,
      subject: "Reset your Bill Buddy password",
      text: `Hi ${rec.u},\n\nUse this link to choose a new password (valid for 1 hour):\n${link}\n\nYour username is: ${rec.u}\n\nIf you didn't ask for this, you can ignore this email. Your password stays the same.\n\nBill Buddy`,
      html: `<p>Hi <b>${rec.u}</b>,</p><p><a href="${link}">Click here to choose a new password</a> (valid for 1 hour).</p><p>Your username is: <b>${rec.u}</b></p><p style="color:#666">If you didn't ask for this, you can ignore this email. Your password stays the same.</p>`,
    });
  } catch (err) {
    console.error("mail failed", err && err.message);
    throw new HttpError(502, "Couldn't send the email right now. Try again later.");
  }
}

async function reset(token, password) {
  checkPassword(password);
  if (badToken(token)) throw new HttpError(400, "This reset link is invalid or expired.");
  const rec = await redis.getdel(resetKey(token)); // single use
  if (!rec || !rec.u) throw new HttpError(400, "This reset link is invalid or expired. Ask for a new one.");
  const user = await redis.get(userKey(rec.u));
  if (!user) throw new HttpError(400, "This reset link is invalid or expired.");
  const next = { ...user, ...(await hashPassword(password)) };
  await redis.set(userKey(rec.u), next);
  await redis.del(`bb:rl:fail:${rec.u}`);
  return { username: rec.u, rec: next };
}

export default async function handler(req, res) {
  res.setHeader("Cache-Control", "no-store");
  try {
    if (req.method === "GET") {
      const user = readUser(req);
      if (!user) return res.status(200).json({ user: null });
      if (redis) {
        try {
          const rec = await redis.get(userKey(user));
          if (!rec) return res.status(200).json({ user: null });
          return res.status(200).json({ user, ...info(rec) });
        } catch (e) { console.error(e); }
      }
      return res.status(200).json({ user });
    }
    if (req.method !== "POST") { res.setHeader("Allow", "GET, POST"); throw new HttpError(405, "Method not allowed"); }

    requireJson(req);
    const body = parseBody(req);
    const action = body.action;

    if (action === "logout") {
      setSessionCookie(req, res, "", 0);
      return res.status(200).json({ ok: true });
    }
    if (!["signup", "login", "forgot", "reset", "verify", "resend", "changeEmail"].includes(action)) throw new HttpError(400, "Unknown action");

    needRedis();
    const ip = clientIp(req);
    const username = String(body.username || "").trim().toLowerCase();
    const email = String(body.email || "").trim().toLowerCase();
    const password = String(body.password || "");

    if (action === "forgot") {
      await forgot(email, req, ip);
      return res.status(200).json({ ok: true });
    }
    if (action === "verify") {
      await verify(body.token);
      return res.status(200).json({ ok: true });
    }
    if (action === "resend" || action === "changeEmail") {
      const me = readUser(req);
      if (!me) throw new HttpError(401, "Please log in again");
      if (action === "resend") { await resend(me, req); return res.status(200).json({ ok: true }); }
      return res.status(200).json(await changeEmail(me, email, req));
    }

    let user = username, rec;
    if (action === "signup") rec = await signup(username, email, password, ip, req);
    else if (action === "login") rec = await login(username, password, ip);
    else ({ username: user, rec } = await reset(body.token, password));

    setSessionCookie(req, res, makeSession(user), SESSION_SECONDS);
    return res.status(200).json({ user, ...info(rec) });
  } catch (err) {
    const known = err instanceof HttpError;
    if (!known) console.error(err);
    return res.status(known ? err.status : 500).json({ error: known ? err.message : "Server error" });
  }
}
