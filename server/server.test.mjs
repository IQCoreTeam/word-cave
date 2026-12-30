import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { createApp } from "./server.mjs";

function app() {
  const chain = { wallet: "W", table: "T", lamports: 1e9, fail: false, carved: [],
    balance: async () => chain.lamports,
    carve: async (row) => { if (chain.fail) throw new Error("rpc"); chain.carved.push(row); return "sig" + chain.carved.length; } };
  const handle = createApp({ dataDir: mkdtempSync(tmpdir() + "/cave-"), chain });
  const call = (method, path, body = {}, ip = "1.1.1.1", now = 1_700_000_000_000) => handle(method, new URL(path, "http://x"), body, ip, now);
  return { chain, call };
}

test("carves clean words and refuses bad ones", async () => {
  const { chain, call } = app();
  const out = await call("POST", "/carve", { to: "10s", from: "40s", words: "  sleep more \u0007 " });
  assert.equal(out.status, 200);
  assert.deepEqual(chain.carved[0], { to: "10s", from: "40s", words: "sleep more", at: 1_700_000_000 });
  assert.equal((await call("POST", "/carve", { to: "all", words: "   " })).status, 400);
  assert.equal((await call("POST", "/carve", { to: "babies", words: "hi" })).status, 400);
  assert.equal((await call("POST", "/carve", { to: "all", from: "old", words: "hi" })).status, 400);
});

test("three carvings a day from one address", async () => {
  const { call } = app();
  for (let i = 0; i < 3; i++) assert.equal((await call("POST", "/carve", { to: "all", words: "a" + i })).status, 200);
  assert.equal((await call("POST", "/carve", { to: "all", words: "more" })).status, 429);
  assert.equal((await call("GET", "/status")).body.left, 0);
  assert.equal((await call("POST", "/carve", { to: "all", words: "other" }, "2.2.2.2")).status, 200);
  assert.equal((await call("POST", "/carve", { to: "all", words: "next day" }, "1.1.1.1", 1_700_000_000_000 + 25 * 3600 * 1000)).status, 200);
});

test("a failed carving is not counted, an empty wallet carves nothing", async () => {
  const { chain, call } = app();
  chain.fail = true;
  assert.equal((await call("POST", "/carve", { to: "all", words: "lost" })).status, 503);
  assert.equal((await call("GET", "/status")).body.left, 3);
  chain.fail = false; chain.lamports = 0;
  const broke = await call("POST", "/carve", { to: "all", words: "x" }, "3.3.3.3", 1_700_000_010_000);
  assert.equal(broke.status, 402);
  assert.equal(broke.body.wallet, "W");
});
