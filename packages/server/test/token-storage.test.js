// Seat tokens are stored as hashes (#1392): a save holds no token, a save from before the change still loads and its members
// still resume, and `open` can seat a DM when the server holds no token for the seat.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { createDesks } from "../src/desks.js";
import { createTables, TOKEN_HASHES_MAX } from "../src/tables.js";
import { startServer, stopAll } from "./helpers.js";

const dirs = [];
const tmp = () => { const d = mkdtempSync(join(tmpdir(), "hextable-tok-")); dirs.push(d); return d; };
after(async () => { await stopAll(); for (const d of dirs) rmSync(d, { recursive: true, force: true }); });

const sha = (token) => createHash("sha256").update(token).digest("hex");
const client = (tables) => {
  const got = [];
  const session = tables.connect({ addr: "10.9.0.1", close() {}, send: (m) => got.push(JSON.parse(JSON.stringify(m))) });
  return { got, say: (m) => session.receive(m), last: (t) => got.findLast((m) => m.t === t), session };
};
// Tables that keep each save as the text the server would write.
const server = (opts = {}) => {
  const saved = {};
  const tables = createTables({ seed: () => 5, save: (t) => { saved[t.code] = JSON.stringify(t); }, ...opts });
  return { tables, saved };
};
// A table with its DM and one player let in: { code, dm, pat } with each one's welcome.
const seated = (tables) => {
  const dm = client(tables); dm.say({ t: "host", name: "Dana" });
  const dmW = dm.last("welcome");
  const pat = client(tables); pat.say({ t: "join", code: dmW.code, name: "Pat" });
  dm.say({ t: "approve", userId: pat.last("welcome").userId, ok: true });
  return { code: dmW.code, dm: dmW, pat: pat.last("welcome"), dmClient: dm };
};
const resume = (tables, code, token) => { const c = client(tables); c.say({ t: "resume", code, token }); return c; };
// Every key of a JSON value, however deep.
const keysOf = (v, out = new Set()) => { if (v && typeof v === "object") for (const [k, x] of Object.entries(v)) { if (!Array.isArray(v)) out.add(k); keysOf(x, out); } return out; };
// The same save as a server before #1392 wrote it: each member's token itself, and no hashes.
const asOldSave = (text, tokens) => {
  const t = JSON.parse(text);
  for (const m of t.members) { delete m.tokenHashes; m.token = tokens[m.id]; }
  return t;
};

test("a save holds no seat token, only its hash; members of a table read back from it resume with their tokens", () => {
  const a = server();
  const s = seated(a.tables);
  const text = a.saved[s.code], file = JSON.parse(text);
  for (const w of [s.dm, s.pat]) {
    assert.ok(typeof w.token === "string" && w.token.length >= 32, "the welcome still carries the token");
    assert.ok(!text.includes(w.token), "the token is not in the save");
  }
  assert.ok(!keysOf(file).has("token"), "no key called token anywhere in the save");
  assert.deepEqual(file.members.map((m) => [m.role, m.tokenHashes]), [["dm", [sha(s.dm.token)]], ["player", [sha(s.pat.token)]]]);
  assert.deepEqual(Object.keys(file.members[0]).sort(), ["approved", "id", "name", "role", "tokenHashes"]);

  // A new server reads the save.
  const b = server({ load: () => [JSON.parse(text)] });
  const dm = resume(b.tables, s.code, s.dm.token), pat = resume(b.tables, s.code, s.pat.token);
  assert.deepEqual([dm.last("welcome").role, dm.last("welcome").userId, dm.last("welcome").token], ["dm", s.dm.userId, s.dm.token], "the DM is welcomed with the same token");
  assert.deepEqual([pat.last("welcome").role, pat.last("welcome").userId, pat.last("welcome").token], ["player", s.pat.userId, s.pat.token]);
  assert.ok(dm.last("update") && pat.last("update"), "and sent the game");
  assert.equal(b.tables.member(s.code, s.pat.token).member.id, s.pat.userId, "the file routes know the token too");
  assert.equal(b.tables.member(s.code, sha(s.pat.token)), null, "the hash in the save is not a token");
  for (const wrong of [sha(s.dm.token), s.dm.token.slice(0, -1) + (s.dm.token.endsWith("x") ? "y" : "x"), "", "undefined", undefined]) {
    const c = resume(b.tables, s.code, wrong);
    assert.equal(c.last("welcome"), undefined);
    assert.equal(c.last("error").expired, true);
  }
  // Nothing written after that holds a token either, and nothing sent to anyone holds a hash.
  dm.say({ t: "act", action: { type: "chronicle", title: "One" } });
  dm.say({ t: "export" });
  for (const w of [s.dm, s.pat]) assert.ok(!b.saved[s.code].includes(w.token));
  for (const c of [dm, pat]) assert.ok(!JSON.stringify(c.got).includes("tokenHashes") && !JSON.stringify(c.got).includes(sha(s.dm.token)) && !JSON.stringify(c.got).includes(sha(s.pat.token)));
});

test("a save from before the change still loads: its members resume with the tokens they hold, and it is written again without them", () => {
  const a = server();
  const s = seated(a.tables);
  const tokens = { [s.dm.userId]: "dm-token-from-an-old-save", [s.pat.userId]: "pat-token-from-an-old-save" };
  const old = asOldSave(a.saved[s.code], tokens);
  assert.deepEqual(Object.keys(old.members[0]).sort(), ["approved", "id", "name", "role", "token"], "the old shape");

  const b = server({ load: () => [structuredClone(old)] });
  // Read at start: written again at once, without the tokens.
  const text = b.saved[s.code];
  assert.ok(text, "the table is saved again when it is read");
  for (const t of Object.values(tokens)) assert.ok(!text.includes(t), "no token in the new save");
  assert.ok(!keysOf(JSON.parse(text)).has("token"));
  assert.deepEqual(JSON.parse(text).members.map((m) => m.tokenHashes), [[sha(tokens[s.dm.userId])], [sha(tokens[s.pat.userId])]]);
  // The members resume with the tokens they have, and are welcomed with them.
  const dm = resume(b.tables, s.code, tokens[s.dm.userId]), pat = resume(b.tables, s.code, tokens[s.pat.userId]);
  assert.deepEqual([dm.last("welcome").role, dm.last("welcome").token], ["dm", tokens[s.dm.userId]]);
  assert.deepEqual([pat.last("welcome").role, pat.last("welcome").token], ["player", tokens[s.pat.userId]]);
  assert.equal(b.tables.member(s.code, tokens[s.dm.userId]).member.role, "dm");
  // And again from the new save, on a third server.
  const c = server({ load: () => [JSON.parse(text)] });
  assert.equal(c.saved[s.code], undefined, "a save in the new form is not written again for being read");
  assert.equal(resume(c.tables, s.code, tokens[s.dm.userId]).last("welcome").token, tokens[s.dm.userId]);
  assert.equal(resume(c.tables, s.code, tokens[s.pat.userId]).last("welcome").token, tokens[s.pat.userId]);
});

test("an old save read lazily (by its code, or only peeked at by a file request) is hashed and written again too", () => {
  const a = server();
  const s = seated(a.tables);
  const tokens = { [s.dm.userId]: "dm-token-from-an-old-save", [s.pat.userId]: "pat-token-from-an-old-save" };
  const old = asOldSave(a.saved[s.code], tokens);
  for (const how of ["resume", "peek"]) {
    const b = server({ index: () => [{ code: s.code, active: 1 }], loadOne: () => structuredClone(old) });
    assert.equal(b.saved[s.code], undefined, "nothing is read at start");
    if (how === "peek") assert.equal(b.tables.member(s.code, tokens[s.pat.userId]).member.id, s.pat.userId);
    else assert.equal(resume(b.tables, s.code, tokens[s.pat.userId]).last("welcome").token, tokens[s.pat.userId]);
    assert.ok(b.saved[s.code] && !b.saved[s.code].includes(tokens[s.pat.userId]) && !b.saved[s.code].includes(tokens[s.dm.userId]), how);
  }
  // A member whose saved token is not a string seats nobody (and "undefined" is not its token).
  const broken = structuredClone(old); delete broken.members[0].token; broken.members[1].token = 7;
  const c = server({ load: () => [broken] });
  for (const guess of ["undefined", "7", ""]) assert.equal(resume(c.tables, s.code, guess).last("welcome"), undefined);
  assert.deepEqual(JSON.parse(c.saved[s.code]).members.map((m) => m.tokenHashes), [[], []]);
});

test("open: with no token held for the seat the device gets one of its own and the others keep working; a sign-out replaces them all", () => {
  const dir = tmp();
  const desks = createDesks({ dir, log() {} });
  const a = server({ desks });
  const dm = client(a.tables); dm.say({ t: "host", name: "Dana" });
  const first = dm.last("welcome"), code = first.code, key = first.deskKey;
  assert.ok(key, "the host is given a desk key");
  const open = (tables) => { const c = client(tables); c.say({ t: "open", code, key }); return c; };

  // While the server holds the seat's token, `open` hands that one out, as before, and nothing is added.
  assert.equal(open(a.tables).last("welcome").token, first.token);
  assert.deepEqual(JSON.parse(a.saved[code]).members[0].tokenHashes, [sha(first.token)]);

  // A new server has only the hash. A DM who resumes first is known again, and `open` then hands out that token.
  const b = server({ desks, load: () => [JSON.parse(a.saved[code])] });
  assert.equal(resume(b.tables, code, first.token).last("welcome").token, first.token);
  assert.equal(open(b.tables).last("welcome").token, first.token);
  assert.equal(b.saved[code], undefined, "nothing changed, nothing saved");

  // `open` before anyone has resumed: a token of this device's own.
  const c = server({ desks, load: () => [JSON.parse(a.saved[code])] });
  const second = open(c.tables).last("welcome");
  assert.equal(second.role, "dm");
  assert.ok(typeof second.token === "string" && second.token.length >= 32 && second.token !== first.token);
  assert.deepEqual(JSON.parse(c.saved[code]).members[0].tokenHashes, [sha(first.token), sha(second.token)]);
  assert.ok(!c.saved[code].includes(second.token) && !c.saved[code].includes(first.token));
  assert.equal(open(c.tables).last("welcome").token, second.token, "a second open is given the token the server now holds");
  // Both resume, here and on the next server, each welcomed with its own token.
  for (const tables of [c.tables, server({ desks, load: () => [JSON.parse(c.saved[code])] }).tables]) {
    assert.equal(resume(tables, code, first.token).last("welcome").token, first.token);
    assert.equal(resume(tables, code, second.token).last("welcome").token, second.token);
  }

  // Sign out other devices: one new token, and neither old one seats anyone.
  const d = server({ desks, load: () => [JSON.parse(c.saved[code])] });
  const asker = resume(d.tables, code, second.token);
  asker.say({ t: "signOut", key });
  const fresh = asker.last("welcome").token;
  assert.ok(fresh !== first.token && fresh !== second.token);
  assert.deepEqual(JSON.parse(d.saved[code]).members[0].tokenHashes, [sha(fresh)]);
  for (const t of [first.token, second.token]) assert.equal(resume(d.tables, code, t).last("welcome"), undefined);
  assert.equal(resume(d.tables, code, fresh).last("welcome").role, "dm");
});

test("a DM seat keeps at most a few tokens: the one unused longest goes first, one that is used stays", () => {
  const desks = createDesks({ dir: tmp(), log() {} });
  let s = server({ desks });
  const dm = client(s.tables); dm.say({ t: "host", name: "Dana" });
  const first = dm.last("welcome"), code = first.code, key = first.deskKey;
  let text = s.saved[code];
  const given = [];
  // Each round is a new server (it holds no token): a device opens the table with the desk key, then the first device resumes.
  for (let i = 0; i < TOKEN_HASHES_MAX + 2; i++) {
    s = server({ desks, load: () => [JSON.parse(text)] });
    const c = client(s.tables); c.say({ t: "open", code, key });
    given.push(c.last("welcome").token);
    assert.equal(resume(s.tables, code, first.token).last("welcome").token, first.token, `round ${i}: the first device still resumes`);
    text = JSON.stringify(s.tables.get(code));                      // the save as an eviction would write it
    assert.ok(JSON.parse(text).members[0].tokenHashes.length <= TOKEN_HASHES_MAX);
  }
  const last = server({ desks, load: () => [JSON.parse(text)] });
  assert.equal(JSON.parse(text).members[0].tokenHashes.length, TOKEN_HASHES_MAX);
  assert.equal(resume(last.tables, code, first.token).last("welcome")?.token, first.token, "the token in use every round was kept");
  assert.equal(resume(last.tables, code, given.at(-1)).last("welcome")?.token, given.at(-1), "so was the newest");
  assert.equal(resume(last.tables, code, given[0]).last("welcome"), undefined, "the oldest unused one went");
});

// ---- the real server and real files ----
function talk(port, messages, done) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(`ws://localhost:${port}/ws`), got = [];
    const timer = setTimeout(() => { ws.close(); reject(new Error(`timed out: ${JSON.stringify(got.map((m) => m.t))}`)); }, 15_000);
    ws.onopen = () => { for (const m of messages) ws.send(JSON.stringify(m)); };
    ws.onmessage = (ev) => { got.push(JSON.parse(ev.data)); if (done(got)) { clearTimeout(timer); ws.close(); resolve(got); } };
    ws.onerror = () => reject(new Error("socket error"));
  });
}
const sat = (g) => g.some((m) => m.t === "update");

test("the real server: a table file holds no seat token, and a file from before the change is read, resumed and rewritten without it", async () => {
  const dir = tmp();
  let s = await startServer({ data: dir, stderr: "pipe" });
  const got = await talk(s.port, [{ t: "host", name: "Dana" }], sat);
  const { code, token } = got.find((m) => m.t === "welcome");
  await s.stop();                                                   // writes what is waiting
  const path = join(dir, `${code}.json`);
  const text = readFileSync(path, "utf8");
  assert.ok(!text.includes(token), "the token is not in the file");
  assert.ok(!keysOf(JSON.parse(text)).has("token"));
  assert.deepEqual(JSON.parse(text).members.map((m) => m.tokenHashes), [[sha(token)]]);

  // The file as a server before the change wrote it.
  const OLD = "an-old-token-kept-by-the-browser";
  const old = JSON.parse(text); delete old.members[0].tokenHashes; old.members[0].token = OLD;
  writeFileSync(path, JSON.stringify(old));
  s = await startServer({ data: dir, stderr: "pipe" });
  const back = await talk(s.port, [{ t: "resume", code, token: OLD }], sat);
  assert.deepEqual([back.find((m) => m.t === "welcome").role, back.find((m) => m.t === "welcome").token], ["dm", OLD]);
  const refused = await talk(s.port, [{ t: "resume", code, token }], (g) => g.some((m) => m.t === "error"));
  assert.equal(refused.find((m) => m.t === "error").expired, true, "the token of the file that was replaced is not this file's");
  await s.stop();
  const after = readFileSync(path, "utf8");
  assert.ok(!after.includes(OLD), "the old file's token is gone from the file");
  assert.deepEqual(JSON.parse(after).members.map((m) => m.tokenHashes), [[sha(OLD)]]);

  s = await startServer({ data: dir, stderr: "pipe" });
  const again = await talk(s.port, [{ t: "resume", code, token: OLD }], sat);
  assert.equal(again.find((m) => m.t === "welcome").token, OLD, "and it still resumes from the rewritten file");
  await s.stop();
});
