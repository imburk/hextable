// scripts/hash-seat-tokens.mjs (T179 (1), #1412): a clear seat token in a save is replaced by the hash the server stores, a save already in
// the new form is not touched, and the seat still resumes with its old token afterwards.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { main as hashSeatTokens } from "../../../scripts/hash-seat-tokens.mjs";
import { createTables, TOKEN_HASHES_MAX, tokenHash } from "../src/tables.js";

const dirs = [];
const tmp = () => { const d = mkdtempSync(join(tmpdir(), "hextable-hst-")); dirs.push(d); return d; };
after(() => { for (const d of dirs) rmSync(d, { recursive: true, force: true }); });

const sha = (token) => createHash("sha256").update(token).digest("hex");
const run = (args, env = {}) => { const out = [], err = []; const code = hashSeatTokens(args, env, (l) => out.push(l), (l) => err.push(l)); return { code, out, err }; };
const client = (tables) => {
  const got = [];
  const session = tables.connect({ addr: "10.9.0.1", close() {}, send: (m) => got.push(JSON.parse(JSON.stringify(m))) });
  return { got, say: (m) => session.receive(m), last: (t) => got.findLast((m) => m.t === t) };
};
// A table made by the server, as its save reads, and the same save as an older server wrote it (each member's token, no hashes).
function made() {
  const saved = {};
  const tables = createTables({ seed: () => 5, save: (t) => { saved[t.code] = JSON.stringify(t); } });
  const dm = client(tables); dm.say({ t: "host", name: "Dana" });
  const dmW = dm.last("welcome");
  const pat = client(tables); pat.say({ t: "join", code: dmW.code, name: "Pat" });
  dm.say({ t: "approve", userId: pat.last("welcome").userId, ok: true });
  return { code: dmW.code, text: saved[dmW.code], dm: dmW, pat: pat.last("welcome") };
}
const oldForm = (text, tokens) => { const t = JSON.parse(text); for (const m of t.members) { delete m.tokenHashes; m.token = tokens[m.id]; } return t; };
const resume = (file, code, token) => {
  const tables = createTables({ seed: () => 5, load: () => [JSON.parse(readFileSync(file, "utf8"))] });
  const c = client(tables); c.say({ t: "resume", code, token });
  return c;
};

test("a clear token is hashed with the server's hash, a hashed save is untouched, and the seats still resume with their old tokens", () => {
  const dir = tmp();
  const a = made(), b = made();
  const tokens = { [a.dm.userId]: "old-dm-token-0123456789abcdef", [a.pat.userId]: "old-pat-token-0123456789abcdef" };
  writeFileSync(join(dir, `${a.code}.json`), JSON.stringify(oldForm(a.text, tokens)));
  writeFileSync(join(dir, `${b.code}.json`), b.text);                                   // already in the new form
  const longAgo = new Date("2026-01-02T03:04:05Z");
  utimesSync(join(dir, `${a.code}.json`), longAgo, longAgo);

  // Dry run: says what it would change, changes nothing.
  const before = readFileSync(join(dir, `${a.code}.json`), "utf8");
  const dry = run([dir]);
  assert.equal(dry.code, 0);
  assert.ok(dry.out.some((l) => l.includes(`${a.code}.json: would hash 2 seat tokens`)), dry.out.join("\n"));
  assert.ok(!dry.out.some((l) => l.includes(`${b.code}.json`)), "the hashed save is not mentioned");
  assert.equal(readFileSync(join(dir, `${a.code}.json`), "utf8"), before, "a dry run writes nothing");
  assert.deepEqual(readdirSync(dir).sort(), [`${a.code}.json`, `${b.code}.json`].sort(), "and leaves no temporary file");

  // --write, the folder given by the environment.
  const untouched = readFileSync(join(dir, `${b.code}.json`), "utf8"), untouchedAt = statSync(join(dir, `${b.code}.json`)).mtimeMs;
  const done = run(["--write"], { DATA_DIR: dir });
  assert.equal(done.code, 0, done.err.join("\n"));
  assert.ok(done.out.some((l) => l.includes(`${a.code}.json: hashed 2 seat tokens`)));
  const text = readFileSync(join(dir, `${a.code}.json`), "utf8"), file = JSON.parse(text);
  for (const t of Object.values(tokens)) assert.ok(!text.includes(t), "no clear token is left");
  assert.ok(!text.includes('"token"'));
  assert.deepEqual(file.members.map((m) => m.tokenHashes), [[sha(tokens[a.dm.userId])], [sha(tokens[a.pat.userId])]]);
  assert.equal(tokenHash(tokens[a.dm.userId]), sha(tokens[a.dm.userId]), "the script's hash is the server's");
  assert.equal(statSync(join(dir, `${a.code}.json`)).mtimeMs, longAgo.getTime(), "the time it was last changed is kept");
  assert.equal(readFileSync(join(dir, `${b.code}.json`), "utf8"), untouched, "a save in the new form is not rewritten");
  assert.equal(statSync(join(dir, `${b.code}.json`)).mtimeMs, untouchedAt);
  assert.deepEqual(readdirSync(dir).sort(), [`${a.code}.json`, `${b.code}.json`].sort(), "no temporary file is left");

  // The seats resume with the tokens they held, and the server finds nothing left to hash.
  const dm = resume(join(dir, `${a.code}.json`), a.code, tokens[a.dm.userId]), pat = resume(join(dir, `${a.code}.json`), a.code, tokens[a.pat.userId]);
  assert.deepEqual([dm.last("welcome").role, dm.last("welcome").userId, dm.last("welcome").token], ["dm", a.dm.userId, tokens[a.dm.userId]]);
  assert.deepEqual([pat.last("welcome").role, pat.last("welcome").userId], ["player", a.pat.userId]);
  assert.equal(resume(join(dir, `${a.code}.json`), a.code, "not-a-token").last("welcome"), undefined);

  // A second run has nothing to do.
  const again = run(["--write", dir]);
  assert.equal(again.code, 0);
  assert.ok(again.out.at(-1).includes("0 rewritten"), again.out.join("\n"));
});

test("archived tables are done too; other files, backups and a save that cannot be read are left alone; hashes already held are kept", () => {
  const dir = tmp();
  const a = made();
  const tok = "an-old-token-for-the-archive-0123";
  mkdirSync(join(dir, "archive", a.code), { recursive: true });
  const arch = join(dir, "archive", a.code, `${a.code}.json`);
  writeFileSync(arch, JSON.stringify(oldForm(a.text, { [a.dm.userId]: tok, [a.pat.userId]: tok + "2" })));
  // A member holding hashes already (the server's) and a token as well: the token's hash joins them, up to the most the server keeps.
  const held = Array.from({ length: TOKEN_HASHES_MAX }, (_, i) => sha(`held-${i}`));
  const t = JSON.parse(a.text); t.members[0].tokenHashes = held; t.members[0].token = "extra-token"; t.members[1].token = "";
  mkdirSync(join(dir, "backups"));
  writeFileSync(join(dir, "backups", `${a.code}.json`), JSON.stringify(oldForm(a.text, { [a.dm.userId]: "kept-in-a-backup" })));
  writeFileSync(join(dir, "notes.json"), JSON.stringify({ members: [{ token: "not a table save" }] }));
  writeFileSync(join(dir, "ZZZZZZ.json"), "{ not json");
  const live = join(dir, "BBBBBB.json");
  writeFileSync(live, JSON.stringify(t));
  const backup = readFileSync(join(dir, "backups", `${a.code}.json`), "utf8");

  const r = run(["--write", dir]);
  assert.equal(r.code, 1, "an unreadable save is reported and the exit code says so, but the rest is done");
  assert.ok(r.err.some((l) => l.includes("ZZZZZZ.json") && l.includes("left alone")));
  assert.equal(readFileSync(join(dir, "notes.json"), "utf8"), JSON.stringify({ members: [{ token: "not a table save" }] }));
  assert.equal(readFileSync(join(dir, "ZZZZZZ.json"), "utf8"), "{ not json");
  assert.equal(readFileSync(join(dir, "backups", `${a.code}.json`), "utf8"), backup, "backups are left alone");
  assert.ok(r.out.some((l) => l.includes(`${a.code}.json (archived): hashed 2 seat tokens`)), r.out.join("\n"));
  assert.ok(!readFileSync(arch, "utf8").includes(tok));
  assert.deepEqual(JSON.parse(readFileSync(arch, "utf8")).members.map((m) => m.tokenHashes), [[sha(tok)], [sha(tok + "2")]]);
  const m = JSON.parse(readFileSync(live, "utf8")).members;
  assert.deepEqual(m[0].tokenHashes, [...held.slice(1), sha("extra-token")], "the newest are kept");
  assert.deepEqual(m[1].tokenHashes, [sha(a.pat.token)], "an empty token is dropped and adds nothing");
  assert.ok(existsSync(arch) && !existsSync(`${arch}.tmp`));
});

test("it refuses a folder that is not there and an option it does not know", () => {
  const dir = join(tmp(), "nope");
  assert.equal(run([dir]).code, 1);
  assert.equal(run(["--writ", tmp()]).code, 1);
});
