// The tool server scripts/hb-mcp.mjs (docs/specs/homebrew.md, task B14): a scripted client starts it as a child process, and
// each tool's answer is held to what scripts/hb.mjs prints for the same document.
import assert from "node:assert/strict";
import { test, after } from "node:test";
import { spawn, spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { HOMEBREW_LIMITS } from "../src/content/schema.js";

const HB = new URL("../../../scripts/hb.mjs", import.meta.url).pathname;
const SERVER = new URL("../../../scripts/hb-mcp.mjs", import.meta.url).pathname;
const SAMPLE = new URL("./fixtures/sample-pack.json", import.meta.url).pathname;
const sample = () => JSON.parse(readFileSync(SAMPLE, "utf8"));
const dir = mkdtempSync(join(tmpdir(), "hb-mcp-"));
const children = [];
after(() => { for (const c of children) c.kill("SIGKILL"); rmSync(dir, { recursive: true, force: true }); });

const file = (name, doc) => { const p = join(dir, name); writeFileSync(p, typeof doc === "string" ? doc : JSON.stringify(doc)); return p; };
const hb = (...args) => { const r = spawnSync(process.execPath, [HB, ...args], { encoding: "utf8", timeout: 60000, maxBuffer: 16 * 1024 * 1024 }); return { code: r.status, out: r.stdout, err: r.stderr }; };
// A tool's result, held to the command line's: the same text in the same order, and the error mark for a nonzero exit.
const same = (res, cli, what) => {
  assert.deepEqual(res.content.map((c) => c.text), [cli.out, cli.err].filter(Boolean), what);
  assert.equal(res.isError, cli.code !== 0, what);
};

// The server as a child: `write` sends bytes as they are, `next` gives the next message it printed. Nothing waits for ever.
function start() {
  const child = spawn(process.execPath, [SERVER], { stdio: ["pipe", "pipe", "pipe"] });
  children.push(child);
  const lines = [], waiting = [];
  let buffered = "", errText = "";
  child.stdout.setEncoding("utf8");
  child.stdout.on("data", (d) => {
    buffered += d;
    for (let nl = buffered.indexOf("\n"); nl >= 0; nl = buffered.indexOf("\n")) {
      const line = buffered.slice(0, nl);
      buffered = buffered.slice(nl + 1);
      if (waiting.length) waiting.shift()(line); else lines.push(line);
    }
  });
  child.stderr.on("data", (d) => { errText += d; });
  const exited = new Promise((done) => child.on("exit", (code) => done(code)));
  const within = (promise, what) => new Promise((ok, no) => {
    const t = setTimeout(() => { child.kill("SIGKILL"); no(new Error(`timed out waiting for ${what}; stderr: ${errText}`)); }, 30000);
    promise.then((v) => { clearTimeout(t); ok(v); });
  });
  const write = (data) => child.stdin.write(data);
  const next = async () => {
    const line = await within(lines.length ? Promise.resolve(lines.shift()) : new Promise((ok) => waiting.push(ok)), "a message");
    const msg = JSON.parse(line);                       // everything on stdout is a protocol message
    assert.equal(msg.jsonrpc, "2.0");
    return msg;
  };
  let n = 0;
  const request = async (method, params) => {
    const id = ++n;
    write(`${JSON.stringify({ jsonrpc: "2.0", id, method, ...(params ? { params } : {}) })}\n`);
    const msg = await next();
    assert.equal(msg.id, id);
    return msg;
  };
  const call = async (name, args) => { const msg = await request("tools/call", { name, arguments: args }); assert.ok(msg.result, JSON.stringify(msg.error)); return msg.result; };
  const close = async () => {
    child.stdin.end();
    const code = await within(exited, "the server to exit");
    assert.equal(buffered, "");
    assert.equal(lines.length, 0, lines.join("\n"));
    return code;
  };
  return { write, next, request, call, close, end: () => child.stdin.end() };
}

test("initialize, the notification, ping and the four tools", { timeout: 60000 }, async () => {
  const s = start();
  const init = await s.request("initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "test", version: "1" } });
  assert.equal(init.result.protocolVersion, "2025-06-18");
  assert.deepEqual(init.result.capabilities, { tools: {} });
  assert.equal(init.result.serverInfo.name, "hextable-homebrew");
  s.write(`${JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized" })}\n`);
  assert.deepEqual((await s.request("ping")).result, {});        // the next message: the notification was not answered
  const { tools } = (await s.request("tools/list")).result;
  assert.deepEqual(tools.map((t) => t.name), ["lintEntry", "readEntry", "dryRunSpell", "schemaOf"]);
  for (const t of tools) { assert.ok(t.description); assert.equal(t.inputSchema.type, "object"); }
  assert.notEqual((await s.request("initialize", { protocolVersion: "1999-01-01" })).result.protocolVersion, "1999-01-01");
  assert.equal(await s.close(), 0);
});

test("each tool gives the command line's answer for the same document", { timeout: 120000 }, async () => {
  const s = start();
  same(await s.call("lintEntry", { pack: sample() }), hb("lint", SAMPLE), "lint");
  same(await s.call("readEntry", { pack: sample() }), hb("read", SAMPLE), "read");
  same(await s.call("dryRunSpell", { pack: sample(), seed: 7, runs: 3 }), hb("dryrun", SAMPLE, "--seed", "7", "--runs", "3"), "dryrun");
  const one = { ...sample(), spells: sample().spells.slice(0, 2) };
  same(await s.call("dryRunSpell", { pack: one, runs: 2, level: 5, slot: 3, events: true }), hb("dryrun", file("two.json", one), "--runs", "2", "--level", "5", "--slot", "3", "--events"), "options");
  same(await s.call("schemaOf", { kind: "spell" }), hb("schema", "spell"), "schema");
  same(await s.call("schemaOf", { kind: "pack" }), hb("schema", "pack"), "pack schema");

  // A problem in the pack is a result marked as an error, not a protocol error, and the text is the command line's.
  const bad = sample(); bad.spells[0].glow = true; bad.spells[1].id = "frost-burst";
  const linted = await s.call("lintEntry", { pack: bad });
  assert.equal(linted.isError, true);
  same(linted, hb("lint", file("bad.json", bad)), "bad pack");
  same(await s.call("lintEntry", { pack: "{ nope" }), hb("lint", file("junk.json", "{ nope")), "not JSON");
  same(await s.call("lintEntry", { pack: JSON.stringify(sample()) }), hb("lint", SAMPLE), "a pack as text");
  same(await s.call("dryRunSpell", { pack: one, runs: 999 }), hb("dryrun", file("two.json", one), "--runs", "999"), "the cap on casts");
  const market = { format: "hextable-market", v: 1, id: "prices", name: "Prices", version: 1, lists: [], stores: [], loot: [] };
  same(await s.call("lintEntry", { pack: market }), hb("lint", file("market.json", market)), "market");
  same(await s.call("readEntry", { pack: market }), hb("read", file("market.json", market)), "market read");
  // A pack nested past the limit is refused in the registry's own words.
  let deep = {}; for (let i = 0; i < 60; i++) deep = { onHit: [deep] };
  same(await s.call("lintEntry", { pack: { ...sample(), spells: [{ ...sample().spells[0], effects: [deep] }] } }), hb("lint", file("deep.json", { ...sample(), spells: [{ ...sample().spells[0], effects: [deep] }] })), "deep");
  assert.equal(await s.close(), 0);
});

test("a lone entry is checked in a pack of its own", { timeout: 60000 }, async () => {
  const s = start();
  const entry = sample().spells[0], source = entry.source.slice("homebrew:".length);
  const alone = file("alone.json", { format: "hextable-pack", v: 1, pack: { id: source, name: "One entry", version: 1, license: "CC0, by the author", attribution: "Written by the author." }, spells: [entry] });
  same(await s.call("lintEntry", { kind: "spell", entry }), hb("lint", alone), "lint");
  same(await s.call("readEntry", { kind: "spell", entry }), hb("read", alone), "read");
  same(await s.call("dryRunSpell", { entry, runs: 2 }), hb("dryrun", alone, "--runs", "2"), "dryrun");
  const gear = JSON.parse(readFileSync(new URL("./fixtures/reader-kinds-pack.json", import.meta.url), "utf8"));
  const read = await s.call("readEntry", { kind: "monster", entry: gear.monsters[0] });
  assert.equal(read.isError, false, read.content.map((c) => c.text).join(""));
  assert.match(read.content[0].text, new RegExp(`^${gear.monsters[0].name} \\[`));
  const odd = await s.call("lintEntry", { kind: "spell", entry: { ...entry, glow: true } });
  assert.equal(odd.isError, true);
  assert.match(odd.content[0].text, /"glow" is not something a spell has/);
  assert.equal(await s.close(), 0);
});

test("a bad line, an unknown method, an unknown tool and bad arguments get the standard errors, and the server goes on", { timeout: 60000 }, async () => {
  const s = start();
  const code = async (line) => { s.write(`${line}\n`); const m = await s.next(); return [m.error?.code, m.id]; };
  assert.deepEqual(await code("{ nope"), [-32700, null]);
  assert.deepEqual(await code("42"), [-32600, null]);
  assert.deepEqual(await code("[]"), [-32600, null]);
  assert.deepEqual(await code('{"jsonrpc":"2.0","id":5}'), [-32600, 5]);
  assert.deepEqual(await code('{"id":6,"method":"ping"}'), [-32600, 6]);
  assert.deepEqual(await code('{"jsonrpc":"2.0","id":{},"method":"ping"}'), [-32600, null]);
  assert.deepEqual(await code('{"jsonrpc":"2.0","id":"a","method":"resources/list"}'), [-32601, "a"]);
  assert.deepEqual(await code('{"jsonrpc":"2.0","id":7,"method":"constructor"}'), [-32601, 7]);
  const refused = async (params) => (await s.request("tools/call", params)).error?.code;
  assert.equal(await refused({ name: "writeFile", arguments: {} }), -32602);
  assert.equal(await refused(undefined), -32602);
  assert.equal(await refused({ name: "lintEntry", arguments: [] }), -32602);
  for (const args of [{}, { pack: 3 }, { pack: [] }, { pack: sample(), entry: {} }, { pack: sample(), kind: "spell" }, { entry: {} }, { entry: {}, kind: "class" }, { entry: "x", kind: "spell" }, { path: SAMPLE }]) {
    for (const name of ["lintEntry", "readEntry"]) assert.equal(await refused({ name, arguments: args }), -32602, `${name} ${JSON.stringify(args).slice(0, 80)}`);
  }
  for (const args of [{ pack: sample(), seed: -1 }, { pack: sample(), runs: 1.5 }, { pack: sample(), level: "3" }, { pack: sample(), events: 1 }, { pack: sample(), file: SAMPLE }]) {
    assert.equal(await refused({ name: "dryRunSpell", arguments: args }), -32602);
  }
  for (const args of [{}, { kind: "class" }, { kind: "__proto__" }, { kind: ["spell"] }]) assert.equal(await refused({ name: "schemaOf", arguments: args }), -32602);
  // Unknown notifications and replies are not answered.
  s.write('{"jsonrpc":"2.0","method":"notifications/nothing"}\n{"jsonrpc":"2.0","id":1,"result":{}}\n\n');
  assert.deepEqual((await s.request("ping")).result, {});
  assert.equal(await s.close(), 0);
});

test("a message in pieces, two in one chunk, and a character split between chunks are read right", { timeout: 60000 }, async () => {
  const s = start();
  await s.request("ping");                              // the server is up, so what follows arrives in the pieces it is sent in
  const word = "Braises é — 🐉";                        // an unknown tool's name comes back in the error
  const bytes = Buffer.from(`${JSON.stringify({ jsonrpc: "2.0", id: "split", method: "tools/call", params: { name: word } })}\r\n`);
  const at = bytes.indexOf(Buffer.from("🐉"));
  assert.ok(at > 0);
  const pause = () => new Promise((ok) => setTimeout(ok, 60));
  let from = 0;
  for (const to of [1, at + 1, at + 2, at + 3, bytes.length]) { s.write(bytes.subarray(from, to)); from = to; await pause(); }
  const split = await s.next();
  assert.equal(split.id, "split");
  assert.equal(split.error.message, `Unknown tool: ${word}`);
  // Two calls sent together are both answered, in order.
  const req = (id) => JSON.stringify({ jsonrpc: "2.0", id, method: "tools/call", params: { name: "schemaOf", arguments: { kind: "spell" } } });
  s.write(`${req(1)}\n${req(2)}\n`);
  assert.equal((await s.next()).id, 1);
  assert.equal((await s.next()).id, 2);
  s.write('{"jsonrpc":"2.0","id":3,"method":"ping"}');       // a last line with no newline is still answered when stdin closes
  const last = s.next();
  s.end();
  assert.equal((await last).id, 3);
  assert.equal(await s.close(), 0);
});

test("a line over the pack limit is refused before it is parsed, even while it is still arriving", { timeout: 60000 }, async () => {
  const s = start();
  const max = HOMEBREW_LIMITS.packBytes;
  const padded = (bytes) => { const head = '{"jsonrpc":"2.0","id":1,"method":"ping","params":{"x":"', tail = '"}}'; return `${head}${"x".repeat(bytes - head.length - tail.length)}${tail}`; };
  s.write(`${padded(max)}\r\n`);
  assert.deepEqual((await s.next()).result, {});
  s.write(`${padded(max + 1)}\n`);
  const over = await s.next();
  assert.equal(over.error.code, -32600);
  assert.match(over.error.message, new RegExp(`at most ${max} bytes`));
  // No newline yet: the refusal comes all the same, and what follows of that line is dropped without a second one.
  s.write("y".repeat(max + 10));
  assert.equal((await s.next()).error.code, -32600);
  for (let i = 0; i < 40; i++) s.write("y".repeat(64 * 1024));
  s.write("\n");
  assert.deepEqual((await s.request("ping")).result, {});
  assert.equal(await s.close(), 0);
});
