// One-off (T179 (1), #1412): rewrite the saves in a DATA_DIR that still hold a seat token in clear, with the hash the server now stores.
//   node scripts/hash-seat-tokens.mjs [DATA_DIR] [--write]
// Run it with the server stopped: a running server holds its tables in memory and saves them again, which would put back what this wrote over.
// DATA_DIR is the argument, else the environment's, else ./data (as the server). Without --write nothing is changed: it prints what it would do.
// It looks at each table save, `<CODE>.json`, in DATA_DIR and in DATA_DIR/archive/<CODE>/. It leaves everything else alone, backups included
// (BACKUP_DIR is another folder; old backups age out with BACKUP_KEEP). A save with no clear token is not touched. A save that is rewritten is
// written to a temporary file beside it and renamed, with the time it was last changed kept (the server archives a table by that time).
// A member's token is hashed with the server's own function (`tokenHash` in tables.js) and kept as the server's `readToken` keeps it: added to
// the hashes the member has, the newest TOKEN_HASHES_MAX kept, and the token itself dropped. The seat then resumes with its old token.
import { existsSync, readdirSync, readFileSync, renameSync, rmSync, statSync, utimesSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { TOKEN_HASHES_MAX, tokenHash } from "../packages/server/src/tables.js";

const SAVE = /^[A-Z0-9]{6}\.json$/;
const CODE = /^[A-Z0-9]{6}$/;
const isHex64 = (h) => typeof h === "string" && /^[0-9a-f]{64}$/.test(h);

// Make one member as the server would read it. True when it held a `token` key (to be dropped).
export function hashMember(m) {
  if (!m || typeof m !== "object" || !Object.hasOwn(m, "token")) return false;
  const clear = typeof m.token === "string" && m.token ? m.token : null;
  delete m.token;
  const kept = (Array.isArray(m.tokenHashes) ? m.tokenHashes : []).filter(isHex64);
  if (clear !== null && !kept.includes(tokenHash(clear))) kept.push(tokenHash(clear));
  m.tokenHashes = kept.slice(-TOKEN_HASHES_MAX);
  return true;
}

// The table saves of a data folder: [{ file, code }], the live ones and the archived ones.
function saves(dir) {
  const out = [];
  const list = (d) => { try { return readdirSync(d); } catch { return []; } };
  for (const name of list(dir).sort()) if (SAVE.test(name)) out.push({ file: join(dir, name), code: name.slice(0, 6) });
  const root = join(dir, "archive");
  for (const code of list(root).sort()) if (CODE.test(code) && existsSync(join(root, code, `${code}.json`))) out.push({ file: join(root, code, `${code}.json`), code, archived: true });
  return out;
}

export function main(argv = process.argv.slice(2), env = process.env, out = (l) => console.log(l), err = (l) => console.error(l)) {
  const write = argv.includes("--write");
  const unknown = argv.filter((a) => a.startsWith("--") && a !== "--write");
  if (unknown.length) { err(`Unknown option ${unknown[0]}. Usage: node scripts/hash-seat-tokens.mjs [DATA_DIR] [--write]`); return 1; }
  const dir = argv.find((a) => !a.startsWith("--")) ?? env.DATA_DIR ?? join(process.cwd(), "data");
  if (!existsSync(dir)) { err(`No data folder at ${dir}. Give it as the argument, or set DATA_DIR as the server has it.`); return 1; }
  let changed = 0, members = 0, failed = 0, looked = 0;
  for (const { file, code, archived } of saves(dir)) {
    looked++;
    const label = `${code}.json${archived ? " (archived)" : ""}`;
    let t;
    try { t = JSON.parse(readFileSync(file, "utf8")); } catch (e) { err(`${label}: could not be read (${e.message}); left alone.`); failed++; continue; }
    let n = 0;
    for (const m of Array.isArray(t?.members) ? t.members : []) if (hashMember(m)) n++;
    if (!n) continue;
    changed++; members += n;
    if (!write) { out(`${label}: would hash ${n} seat token${n === 1 ? "" : "s"}`); continue; }
    const tmp = `${file}.tmp`;
    try {
      const before = statSync(file);
      writeFileSync(tmp, JSON.stringify(t), { mode: before.mode });
      utimesSync(tmp, before.atime, before.mtime);
      renameSync(tmp, file);
      out(`${label}: hashed ${n} seat token${n === 1 ? "" : "s"}`);
    } catch (e) { try { rmSync(tmp, { force: true }); } catch { /* nothing to clean */ } err(`${label}: not written (${e.code ?? e.message}).`); failed++; changed--; members -= n; }
  }
  out(`${looked} table save${looked === 1 ? "" : "s"} looked at; ${changed} ${write ? "rewritten" : "would be rewritten"} (${members} seat token${members === 1 ? "" : "s"}).`);
  if (!write && changed) out("Nothing was changed. Run it again with --write, with the server stopped, to rewrite them.");
  return failed ? 1 : 0;
}
if (process.argv[1] === fileURLToPath(import.meta.url)) process.exit(main());
