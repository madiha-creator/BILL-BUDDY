// Bill Buddy - private ledger API (Vercel serverless function + Upstash Redis)
//
// Every request must carry the login cookie. The ledger used is ALWAYS the logged-in
// user's own, never one chosen by the request, so nobody can read or change anyone else's data.
//
//   GET  /api/room?v=VERSION  -> { same:true } if nothing changed, else { r, e, v }
//   POST /api/room { action, ... } -> { r, e, v }   (the new state)
//
// One Redis key per account:  bb:ledger:<username>  ->  { r:[names], e:[expenses], v:version, n:nextId }

import { redis, HttpError, needRedis, readUser, requireJson, parseBody } from "./_lib.js";

const CATS = ["Electricity/WAPDA", "Internet", "Groceries", "Water/Gas", "Rent", "Other"];
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const TTL = 60 * 60 * 24 * 180; // a ledger is kept for 180 days after its last change
const MAX_ROOMMATES = 30;
const MAX_EXPENSES = 1000;
const MAX_PAISA = 10_000_000_000; // Rs. 100,000,000

const key = (user) => `bb:ledger:${user}`;
const empty = () => ({ r: [], e: [], v: 0, n: 1 });

async function load(room) {
  const doc = await redis.get(key(room));
  if (!doc) return empty();
  return typeof doc === "string" ? JSON.parse(doc) : doc;
}

// Compare-and-set: only saves if nothing changed since we read it, so two devices
// adding a bill at the same moment can't overwrite each other.
const CAS = `
local cur = redis.call('GET', KEYS[1])
local v = 0
if cur then v = cjson.decode(cur).v end
if v == tonumber(ARGV[1]) then
  redis.call('SET', KEYS[1], ARGV[2], 'EX', ARGV[3])
  return 1
end
return 0`;

async function save(room, doc, expectedVersion) {
  const ok = await redis.eval(CAS, [key(room)], [String(expectedVersion), JSON.stringify(doc), String(TTL)]);
  return ok === 1;
}

const cleanText = (s, max) => String(s ?? "").replace(/\s+/g, " ").trim().slice(0, max);
const today = () => new Date().toISOString().slice(0, 10);
const daysAgo = (n) => new Date(Date.now() - n * 86400000).toISOString().slice(0, 10);

function sampleData() {
  const r = ["Ali", "Sara", "Hamza", "Ayesha"];
  const rows = [
    ["Electricity bill", "Electricity/WAPDA", 1845000, "Ali", 2],
    ["Internet - PTCL", "Internet", 350000, "Sara", 5],
    ["Groceries", "Groceries", 620000, "Hamza", 7],
    ["Gas bill", "Water/Gas", 280000, "Ayesha", 9],
    ["Hostel rent share", "Rent", 4000000, "Ali", 12],
    ["Water tanker", "Water/Gas", 150000, "Sara", 14],
    ["Cleaning supplies", "Other", 95000, "Hamza", 16],
  ];
  const e = rows.map(([title, cat, paisa, by, ago], i) => ({ id: i + 1, title, cat, paisa, by, date: daysAgo(ago) }));
  return { r, e, n: e.length + 1 };
}

// Applies one action to the ledger. Throws HttpError for bad input.
function applyAction(doc, body) {
  const { action } = body;
  switch (action) {
    case "addRoommate": {
      const name = cleanText(body.name, 30);
      if (!name) throw new HttpError(400, "Enter a name first");
      if (doc.r.some((x) => x.toLowerCase() === name.toLowerCase())) throw new HttpError(400, `${name} is already added`);
      if (doc.r.length >= MAX_ROOMMATES) throw new HttpError(400, `Maximum ${MAX_ROOMMATES} roommates`);
      doc.r.push(name);
      break;
    }
    case "removeRoommate": {
      const name = cleanText(body.name, 30);
      if (!doc.r.includes(name)) throw new HttpError(404, "Roommate not found");
      if (doc.e.some((x) => x.by === name)) throw new HttpError(400, `${name} has paid bills, delete those first`);
      doc.r = doc.r.filter((x) => x !== name);
      break;
    }
    case "addExpense": {
      const cat = CATS.includes(body.cat) ? body.cat : "Other";
      const title = cleanText(body.title, 80) || cat;
      const paisa = Number(body.paisa);
      const by = cleanText(body.by, 30);
      const date = DATE_RE.test(body.date) ? body.date : today();
      if (!doc.r.length) throw new HttpError(400, "Add at least one roommate first");
      if (!Number.isInteger(paisa) || paisa <= 0) throw new HttpError(400, "Amount must be greater than zero");
      if (paisa > MAX_PAISA) throw new HttpError(400, "Amount is too large");
      if (!doc.r.includes(by)) throw new HttpError(400, "Pick who paid");
      if (doc.e.length >= MAX_EXPENSES) throw new HttpError(400, `Maximum ${MAX_EXPENSES} expenses per account`);
      doc.e.push({ id: doc.n++, title, cat, paisa, by, date });
      break;
    }
    case "deleteExpense": {
      const id = Number(body.id);
      if (!doc.e.some((x) => x.id === id)) throw new HttpError(404, "Expense not found");
      doc.e = doc.e.filter((x) => x.id !== id);
      break;
    }
    case "sample": {
      Object.assign(doc, sampleData());
      break;
    }
    case "reset": {
      Object.assign(doc, { r: [], e: [], n: 1 });
      break;
    }
    default:
      throw new HttpError(400, "Unknown action");
  }
}

async function mutate(room, body) {
  for (let attempt = 0; attempt < 5; attempt++) {
    const doc = await load(room);
    const expected = doc.v;
    applyAction(doc, body);
    doc.v = expected + 1;
    if (await save(room, doc, expected)) return doc;
    // someone else saved first - re-read and try again
  }
  throw new HttpError(409, "Busy, please try again");
}

export default async function handler(req, res) {
  res.setHeader("Cache-Control", "no-store");
  try {
    const user = readUser(req);
    if (!user) throw new HttpError(401, "Please log in");
    needRedis();

    if (req.method === "GET") {
      const doc = await load(user);
      if (String(doc.v) === String(req.query.v)) return res.status(200).json({ same: true });
      return res.status(200).json({ r: doc.r, e: doc.e, v: doc.v });
    }

    if (req.method === "POST") {
      requireJson(req);
      const doc = await mutate(user, parseBody(req));
      return res.status(200).json({ r: doc.r, e: doc.e, v: doc.v });
    }

    res.setHeader("Allow", "GET, POST");
    throw new HttpError(405, "Method not allowed");
  } catch (err) {
    const known = err instanceof HttpError;
    if (!known) console.error(err);
    return res.status(known ? err.status : 500).json({ error: known ? err.message : "Server error" });
  }
}
