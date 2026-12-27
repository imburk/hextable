// The server's identity (#2234; docs/specs/portable-characters.md, Decision 4, review points 4 and 14). Every key here is made by the test, when it runs.
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { createPublicKey, verify } from "node:crypto";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, symlinkSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { keyIdOf } from "../../rules/src/lineage.js";
import { runBackup } from "../src/backup.js";
import { KEY_FILE, loadIdentity, OFFICIAL_PUBLIC_KEY, serverInfo } from "../src/identity.js";

const made = [];
const folder = () => { const d = mkdtempSync(join(tmpdir(), "hextable-id-")); made.push(d); return d; };
after(() => { for (const d of made) rmSync(d, { recursive: true, force: true }); });
const posix = process.platform !== "win32";
// What of a key file must be seen nowhere else: the private key as written, and its 32 secret bytes in the usual spellings.
export function secretsOf(dir) {
  const { privateKey } = JSON.parse(readFileSync(join(dir, KEY_FILE), "utf8")), seed = Buffer.from(privateKey, "base64").subarray(-32);
  return [privateKey, seed.toString("base64").replace(/=+$/, ""), seed.toString("base64url"), seed.toString("hex")];
}
const quiet = () => { const lines = []; return { lines, log: (l) => lines.push(l) }; };
const signs = (id, text) => verify(null, Buffer.from(text), createPublicKey({ key: { kty: "OKP", crv: "Ed25519", x: Buffer.from(id.publicKey, "base64").toString("base64url") }, format: "jwk" }), Buffer.from(id.sign(text), "base64"));

test("the key is made once, for its owner alone, and read again after that", async () => {
  const dir = folder(), a = loadIdentity({ dir });
  assert.match(a.keyId, /^[0-9a-f]{16}$/);
  assert.equal(a.keyId, await keyIdOf(a.publicKey));
  assert.deepEqual(readdirSync(dir), [KEY_FILE], "no temporary file is left");
  if (posix) assert.equal(statSync(join(dir, KEY_FILE)).mode & 0o777, 0o600);
  const before = readFileSync(join(dir, KEY_FILE), "utf8");
  const tmp = join(dir, `${KEY_FILE}.abc.tmp`), long = new Date(Date.now() - 3_600_000);
  writeFileSync(tmp, "a write that was cut short");
  utimesSync(tmp, long, long);
  const b = loadIdentity({ dir });
  assert.deepEqual([b.keyId, b.publicKey, b.problem], [a.keyId, a.publicKey, null]);
  assert.equal(readFileSync(join(dir, KEY_FILE), "utf8"), before);
  assert.deepEqual(readdirSync(dir), [KEY_FILE]);
  assert.ok(signs(b, "a block"));
});

test("a temporary file just written is another starting process's, and is left to it", () => {
  const dir = folder(), tmp = join(dir, `${KEY_FILE}.abc.tmp`);
  writeFileSync(tmp, "half a key");
  assert.match(loadIdentity({ dir }).keyId, /^[0-9a-f]{16}$/);
  assert.ok(existsSync(tmp));
});

test("processes starting together on an empty folder all get the one key", async () => {
  const url = new URL("../src/identity.js", import.meta.url).href;
  for (let round = 0; round < 6; round++) {
    const dir = folder(), at = Date.now() + 250;
    const code = `const { loadIdentity } = await import(${JSON.stringify(url)}); while (Date.now() < ${at}); process.stdout.write(String(loadIdentity({ dir: ${JSON.stringify(dir)} }).keyId));`;
    const ids = await Promise.all(Array.from({ length: 4 }, () => new Promise((done, failed) => execFile(process.execPath, ["--input-type=module", "-e", code], (err, out) => (err ? failed(err) : done(out))))));
    assert.match(ids[0], /^[0-9a-f]{16}$/);
    assert.deepEqual(ids, [ids[0], ids[0], ids[0], ids[0]]);
  }
});

test("nothing handed out holds the private key, and GET /api/server's answer is the public key and id alone", () => {
  const dir = folder(), id = loadIdentity({ dir }), out = JSON.stringify([id, serverInfo(id), Object.keys(id), Object.values(id).map(String), id.sign("x")]);
  for (const secret of secretsOf(dir)) assert.ok(!out.includes(secret));
  assert.deepEqual(serverInfo(id), { keyId: id.keyId, publicKey: id.publicKey, v: 1 });
});

test("a key that cannot be saved signs nothing, and the server says so", () => {
  const missing = join(folder(), "no", "such");
  const taken = folder(); mkdirSync(join(taken, KEY_FILE));                                  // a folder where the file goes
  const dangling = folder(); if (posix) symlinkSync(join(dangling, "gone", "key"), join(dangling, KEY_FILE));
  for (const dir of [missing, taken, ...(posix ? [dangling] : [])]) {
    const said = quiet(), id = loadIdentity({ dir, log: said.log });
    assert.deepEqual([id.keyId, id.publicKey], [null, null]);
    assert.throws(() => id.sign("a block"), /no key/);
    assert.equal(said.lines.length, 1);
    assert.match(said.lines[0], /not signed/);
    assert.deepEqual(serverInfo(id), { keyId: null, publicKey: null, v: 1 });
  }
  assert.deepEqual(readdirSync(taken), [KEY_FILE]);
});

test("a damaged key file is left as it is and never quoted", () => {
  const dir = folder(), good = loadIdentity({ dir }), path = join(dir, KEY_FILE), secrets = secretsOf(dir), text = readFileSync(path, "utf8");
  const held = JSON.parse(text), other = folder(); loadIdentity({ dir: other });
  for (const bad of [text.slice(0, -20), `x${text}`, "", JSON.stringify({ ...held, v: 2 }), JSON.stringify({ ...held, publicKey: JSON.parse(readFileSync(join(other, KEY_FILE), "utf8")).publicKey })]) {
    writeFileSync(path, bad);
    const said = quiet(), id = loadIdentity({ dir, log: said.log });
    assert.equal(id.keyId, null, bad.slice(0, 30));
    for (const secret of secrets) assert.ok(!`${said.lines.join()}${id.problem}`.includes(secret.slice(0, 8)), "a piece of the key was quoted");
    assert.equal(readFileSync(path, "utf8"), bad, "never written over: it is someone's identity");
  }
  writeFileSync(path, text);
  assert.equal(loadIdentity({ dir }).keyId, good.keyId);
});

test("a key file others could read is closed to them", { skip: !posix }, () => {
  const dir = folder(), first = loadIdentity({ dir });
  chmodSync(join(dir, KEY_FILE), 0o644);
  const said = quiet(), id = loadIdentity({ dir, log: said.log });
  assert.equal(id.keyId, first.keyId);
  assert.equal(statSync(join(dir, KEY_FILE)).mode & 0o777, 0o600);
  assert.match(said.lines.join(), /could be read by others/);
});

test("no backup holds the key", async () => {
  const dir = folder(), out = folder();
  loadIdentity({ dir });
  writeFileSync(join(dir, `${KEY_FILE}.abc.tmp`), "part");
  writeFileSync(join(dir, "ABCDEF.json"), "{}");
  const r = await runBackup({ dataDir: dir, backupDir: out });
  assert.ok(r.ok, r.error);
  assert.deepEqual(readdirSync(join(out, r.name)), ["ABCDEF.json"]);
  assert.ok(existsSync(join(dir, KEY_FILE)));
  // A folder that holds a key and nothing else is still an empty data folder (a volume that did not mount).
  const bare = folder(); loadIdentity({ dir: bare });
  assert.match((await runBackup({ dataDir: bare, backupDir: out })).error, /is empty/);
});

test("there is no official key yet, so none is built in", () => assert.equal(OFFICIAL_PUBLIC_KEY, ""));
