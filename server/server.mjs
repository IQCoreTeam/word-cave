// Word Cave server: carves a visitor's words on chain with its own wallet, so
// writing is free and needs no wallet. It keeps no words itself, only who wrote
// when (as salted hashes), to hold each address to a few carvings a day.
import { createHash, randomBytes } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { DatabaseSync } from "node:sqlite";

const MIN_BALANCE = Number(process.env.MIN_BALANCE) || 3_000_000;   // below this the cave stops carving and asks for SOL
const DAILY_MAX = Number(process.env.DAILY_MAX) || 300;             // carvings per 24 h in all, the most the wallet can lose in a day
const PER_ADDRESS = 3;                                              // carvings per 24 h from one address
const DAY_MS = 24 * 3600 * 1000;
export const AGES = ["10s", "20s", "30s", "40s", "50s", "60s"];     // "60s" is sixty and over
const clean = (v, max) => String(v ?? "").replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, "").trim().slice(0, max);

// `chain` is { wallet, table, balance(), carve(row) }; tests pass a fake one.
export function createApp({ dataDir, chain }) {
  mkdirSync(dataDir, { recursive: true });
  const db = new DatabaseSync(dataDir + "/cave.sqlite");
  db.exec("PRAGMA journal_mode = WAL");
  db.exec("CREATE TABLE IF NOT EXISTS carvings (ip TEXT NOT NULL, at INTEGER NOT NULL)");

  // Addresses are stored only as salted hashes; the salt lives beside the database.
  const saltPath = dataDir + "/ip.salt";
  if (!existsSync(saltPath)) writeFileSync(saltPath, randomBytes(32), { mode: 0o600 });
  const salt = readFileSync(saltPath);

  const note = db.prepare("INSERT INTO carvings (ip, at) VALUES (?, ?)");
  const forget = db.prepare("DELETE FROM carvings WHERE ip = ? AND at = ?");
  const byAddress = db.prepare("SELECT COUNT(*) AS n FROM carvings WHERE ip = ? AND at > ?");
  const byAll = db.prepare("SELECT COUNT(*) AS n FROM carvings WHERE at > ?");

  // The balance is asked of the RPC at most once every few seconds, however often visitors ask us.
  let balanceAt = -Infinity, lastBalance = 0;
  async function balanceNow(now) {
    if (now - balanceAt > 4000) { lastBalance = await chain.balance(); balanceAt = now; }
    return lastBalance;
  }

  // { status, body } for one request. `now` is passed in so tests own the clock.
  return async function handle(method, url, body, ip, now) {
    const path = url.pathname, who = createHash("sha256").update(salt).update(ip).digest("hex");

    if (method === "GET" && path === "/status") {
      const balance = await balanceNow(now);
      return { status: 200, body: { wallet: chain.wallet, table: chain.table, open: balance >= MIN_BALANCE, left: Math.max(0, PER_ADDRESS - byAddress.get(who, now - DAY_MS).n) } };
    }

    if (method === "POST" && path === "/carve") {
      const row = { to: String(body.to), from: String(body.from ?? ""), words: clean(body.words, 280), at: Math.floor(now / 1000) };
      if (!row.words || !["all", ...AGES].includes(row.to) || !["", ...AGES].includes(row.from)) return { status: 400, body: { error: "bad carving" } };
      if (await balanceNow(now) < MIN_BALANCE) return { status: 402, body: { error: "The carver is out of SOL.", wallet: chain.wallet } };
      if (byAddress.get(who, now - DAY_MS).n >= PER_ADDRESS || byAll.get(now - DAY_MS).n >= DAILY_MAX) return { status: 429, body: { error: "Enough for today." } };
      note.run(who, now);   // counted before the carving starts, so a burst of requests cannot pass the limit together
      try {
        return { status: 200, body: { sig: await chain.carve(row), row } };
      } catch (e) {
        console.error("carve failed:", e);
        forget.run(who, now);
        return { status: 503, body: { error: "The carving did not land." } };
      }
    }
    return { status: 404, body: { error: "not found" } };
  };
}

if (process.argv[1] === new URL(import.meta.url).pathname) {
  const { openChain } = await import("./chain.mjs");
  const dataDir = process.env.DATA_DIR || "./data";
  mkdirSync(dataDir, { recursive: true });
  const chain = openChain({ dataDir, rpc: process.env.RPC || "https://api.devnet.solana.com", gateway: process.env.GATEWAY || "https://dev-gateway.iqlabs.dev" });
  const handle = createApp({ dataDir, chain });
  const origins = (process.env.CORS_ORIGIN || "").split(",");
  const allowed = (origin) => origins.includes(origin) || /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin || "");

  createServer(async (req, res) => {
    const origin = req.headers.origin;
    const headers = { "Content-Type": "application/json", "Vary": "Origin", "Cache-Control": "no-store" };
    if (allowed(origin)) Object.assign(headers, { "Access-Control-Allow-Origin": origin, "Access-Control-Allow-Headers": "Content-Type", "Access-Control-Allow-Methods": "GET, POST" });
    if (req.method === "OPTIONS") { res.writeHead(204, headers).end(); return; }
    // Behind a proxy the socket is always the proxy, so the visitor's address comes from its header.
    const ip = req.headers["cf-connecting-ip"] || String(req.headers["x-forwarded-for"] || "").split(",")[0].trim() || req.socket.remoteAddress;
    let out;
    try {
      let raw = "";
      for await (const chunk of req) { raw += chunk; if (raw.length > 4096) throw new Error("too large"); }
      out = await handle(req.method, new URL(req.url, "http://x"), raw ? JSON.parse(raw) : {}, ip, Date.now());
    } catch (e) {
      out = { status: 400, body: { error: "bad request" } };
    }
    res.writeHead(out.status, headers).end(JSON.stringify(out.body));
  }).listen(Number(process.env.PORT) || 8793, () => console.log("word-cave listening, wallet " + chain.wallet + ", table " + chain.table));
}
