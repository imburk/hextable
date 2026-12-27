// Who this server is (docs/specs/portable-characters.md, Decision 4; stage P3): an Ed25519 key pair made once, kept in DATA_DIR/server-key.json for
// its owner alone, and used to sign the blocks of character histories (chars.js).
//
// The private key never leaves this module: it is held in a closure as a KeyObject, is in no value handed out, and no message here quotes the file
// or an error that could quote it (a JSON parse error carries a piece of the text). A key that could not be saved, or cannot be read, or that others
// on the machine could read and that cannot be closed to them, signs nothing: the server says so once and plays on.
import { createHash, createPrivateKey, createPublicKey, generateKeyPairSync, randomBytes, sign } from "node:crypto";
import { chmodSync, closeSync, fchmodSync, fsyncSync, linkSync, openSync, readdirSync, readFileSync, renameSync, rmSync, statSync, existsSync, writeFileSync } from "node:fs";
import { join } from "node:path";

export const KEY_FILE = "server-key.json";
// The project's own public key (base64, 32 bytes), whose signatures alone read `official` (Decision 4). The owner has not made one, so no key is official.
export const OFFICIAL_PUBLIC_KEY = "";

const STALE_MS = 10 * 60 * 1000;                                       // a temporary key file this old belongs to no server that is still starting
const NO_HARD_LINKS = ["EPERM", "ENOTSUP", "EOPNOTSUPP", "ENOSYS", "EXDEV"];
const why = (err) => String(err?.code ?? "unreadable").slice(0, 40);
class Refused extends Error {}

const rawPublic = (privateKey) => Buffer.from(createPublicKey(privateKey).export({ format: "jwk" }).x, "base64url");
export const keyIdFor = (raw) => createHash("sha256").update(raw).digest("hex").slice(0, 16);

// Open to group or others: closed, or refused. Windows has no such bits to speak of.
function ownerOnly(path, log) {
  if (process.platform === "win32" || !(statSync(path).mode & 0o077)) return;
  try { chmodSync(path, 0o600); } catch { /* looked at below */ }
  if (statSync(path).mode & 0o077) throw new Refused(`${KEY_FILE} can be read by others and its permissions could not be changed`);
  log(`Server key: ${KEY_FILE} could be read by others; its permissions are now owner only. If anyone else can use this machine, delete it to make a new key.`);
}

// The saved key, null when there is none. Throws Refused for a file that is not a key this module wrote.
function readKey(path, log) {
  let text;
  try { text = readFileSync(path, "utf8"); }
  catch (err) { if (err.code === "ENOENT") return null; throw new Refused(`${KEY_FILE} cannot be read (${why(err)})`); }
  let privateKey, held;
  try {
    held = JSON.parse(text);
    privateKey = createPrivateKey({ key: Buffer.from(held.privateKey, "base64"), format: "der", type: "pkcs8" });
  } catch { throw new Refused(`${KEY_FILE} is damaged`); }             // never the parser's words: they can quote the key
  if (held.v !== 1 || privateKey.asymmetricKeyType !== "ed25519") throw new Refused(`${KEY_FILE} is not a key this server wrote`);
  const raw = rawPublic(privateKey);
  if (held.publicKey !== raw.toString("base64")) throw new Refused(`${KEY_FILE} is damaged (its public key is not its private key's)`);
  ownerOnly(path, log);
  return { privateKey, publicKey: held.publicKey, keyId: keyIdFor(raw) };
}

// Write a new key so that the file is either absent or whole: a temporary file made for the owner alone, then linked to its name, which never
// replaces a key already there.
function writeKey(dir, path) {
  const { privateKey } = generateKeyPairSync("ed25519");
  const raw = rawPublic(privateKey);
  const text = JSON.stringify({ v: 1, keyId: keyIdFor(raw), publicKey: raw.toString("base64"), privateKey: privateKey.export({ format: "der", type: "pkcs8" }).toString("base64") });
  const tmp = join(dir, `${KEY_FILE}.${randomBytes(6).toString("hex")}.tmp`);
  try {
    const fd = openSync(tmp, "wx", 0o600);
    try {
      try { fchmodSync(fd, 0o600); } catch { /* a file system without modes: ownerOnly looks at the result */ }
      writeFileSync(fd, text);
      fsyncSync(fd);
    } finally { closeSync(fd); }
    try { linkSync(tmp, path); }
    catch (err) {
      if (err.code === "EEXIST") return;                               // another was there first: it is read
      if (!NO_HARD_LINKS.includes(err.code) || existsSync(path)) throw err;
      renameSync(tmp, path);
    }
    try { const d = openSync(dir, "r"); try { fsyncSync(d); } finally { closeSync(d); } } catch { /* not every system syncs a folder */ }
  } finally { rmSync(tmp, { force: true }); }
}

const without = (problem) => Object.freeze({ keyId: null, publicKey: null, problem, sign: () => { throw new Error("this server has no key"); } });

// The server's identity, from `dir`: { keyId, publicKey, problem, sign(text) -> base64 }. keyId is null, and `sign` throws, when the server must not
// sign. Never throws.
export function loadIdentity({ dir, log = (line) => console.error(line) } = {}) {
  const path = join(dir, KEY_FILE);
  try {
    // A temporary file left by a stop in the middle of writing holds a key that is in no use. A new one may be another process's, about to be linked.
    try {
      for (const n of readdirSync(dir)) if (n.startsWith(`${KEY_FILE}.`) && n.endsWith(".tmp") && Date.now() - statSync(join(dir, n)).mtimeMs > STALE_MS) rmSync(join(dir, n), { force: true });
    } catch { /* the write below says why */ }
    let key = readKey(path, log);
    if (!key) {
      let failed = null;
      try { writeKey(dir, path); } catch (err) { failed = why(err); }
      key = readKey(path, log);                                        // signing is only ever with a key read back from the disk, ours or another's
      if (!key && failed) throw new Refused(`${KEY_FILE} could not be written (${failed})`);
      if (!key) throw new Refused(`${KEY_FILE} could not be saved`);
    }
    const { privateKey, publicKey, keyId } = key;
    return Object.freeze({ keyId, publicKey, problem: null, sign: (text) => sign(null, Buffer.from(text, "utf8"), privateKey).toString("base64") });
  } catch (err) {
    const problem = err instanceof Refused ? err.message : `the server key could not be set up (${why(err)})`;
    log(`Server key: ${problem}. Character histories are not signed; play is not affected.`);
    return without(problem);
  }
}

// What GET /api/server answers: the public key and its id, and nothing else.
export const serverInfo = (identity) => ({ keyId: identity.keyId, publicKey: identity.publicKey, v: 1 });
