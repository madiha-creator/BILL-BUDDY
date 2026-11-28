// Shared helpers: Redis connection, errors, and signed login sessions.
// (Files starting with "_" inside /api are NOT exposed as public endpoints.)

import { Redis } from "@upstash/redis";
import crypto from "node:crypto";

// Works with both the Upstash env names and the Vercel "KV_*" names.
const url = process.env.UPSTASH_REDIS_REST_URL || process.env.KV_REST_API_URL;
const token = process.env.UPSTASH_REDIS_REST_TOKEN || process.env.KV_REST_API_TOKEN;
export const redis = url && token ? new Redis({ url, token }) : null;

export class HttpError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}

export function needRedis() {
  if (!redis) throw new HttpError(500, "Database not connected. Add an Upstash Redis store to this Vercel project and redeploy.");
}

// Secret used to sign login cookies. Set SESSION_SECRET in Vercel to your own long random text
// (recommended). If you don't, one is derived from your private database token.
const secret = () =>
  process.env.SESSION_SECRET || crypto.createHash("sha256").update("bb-session:" + token).digest("hex");

const COOKIE = "bb_session";
export const SESSION_SECONDS = 60 * 60 * 24 * 30; // stay logged in for 30 days

const sign = (payload) => crypto.createHmac("sha256", secret()).update(payload).digest("base64url");

export function makeSession(username) {
  const payload = Buffer.from(JSON.stringify({ u: username, exp: Date.now() + SESSION_SECONDS * 1000 })).toString("base64url");
  return payload + "." + sign(payload);
}

// Returns the logged-in username (lowercase) or null.
export function readUser(req) {
  const raw = (req.headers.cookie || "").split(/;\s*/).find((c) => c.startsWith(COOKIE + "="));
  if (!raw) return null;
  const [payload, sig] = raw.slice(COOKIE.length + 1).split(".");
  if (!payload || !sig) return null;
  const a = Buffer.from(sig), b = Buffer.from(sign(payload));
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
  try {
    const d = JSON.parse(Buffer.from(payload, "base64url").toString());
    return d.exp > Date.now() && typeof d.u === "string" ? d.u : null;
  } catch { return null; }
}

export function setSessionCookie(req, res, value, maxAge) {
  const secure = String(req.headers["x-forwarded-proto"] || "").includes("https");
  res.setHeader("Set-Cookie", `${COOKIE}=${value}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAge}${secure ? "; Secure" : ""}`);
}

export function requireJson(req) {
  if (!String(req.headers["content-type"] || "").includes("application/json")) throw new HttpError(415, "Bad request");
}

export const parseBody = (req) =>
  typeof req.body === "string" ? JSON.parse(req.body || "{}") : req.body || {};

export const clientIp = (req) =>
  String(req.headers["x-forwarded-for"] || "").split(",")[0].trim() || "unknown";
