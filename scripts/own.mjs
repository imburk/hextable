// Give a table that has no owner to a desk (docs/specs/dm-desks.md, migration), for a DM who lost the table's token. Run on the host, in the
// server's own environment so it sees the same DATA_DIR, WITH THE SERVER STOPPED: a running server holds the table in memory and would write
// its own copy over this change.
//   node scripts/own.mjs <code> <deskId>            assign the table to the desk
//   node scripts/own.mjs <code> <deskId> --force    also when the table already has an owner (it is taken from that desk)
//   --data <dir>                                    the data folder (default DATA_DIR, else ./data)
// The desk is written first (a temporary file, then a rename), then the table's save the same way, so a stop in between leaves a desk that lists
// a table with no owner, which the server mends when the DM opens it. Nothing is deleted. Shell access to the data folder already means owning
// every table in it, so this adds no way in. No key, token or code is read out or printed.
import { chmodSync, existsSync, readFileSync, renameSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { createDesks } from "../packages/server/src/desks.js";

export function main(argv = process.argv.slice(2), env = process.env, out = (l) => console.log(l), err = (l) => console.error(l)) {
  const arg = (name) => { const i = argv.indexOf(`--${name}`); return i >= 0 ? argv[i + 1] : undefined; };
  const dir = arg("data") ?? env.DATA_DIR ?? join(process.cwd(), "data");
  const force = argv.includes("--force");
  const skip = new Set(); argv.forEach((a, i) => { if (a === "--data") { skip.add(i); skip.add(i + 1); } });
  // A desk id is random base64url and may itself begin with "--", so only the two options above are taken out; what else begins so is an option only where a code would stand.
  const rest = argv.filter((a, i) => a !== "--force" && !skip.has(i));
  const [code, deskId] = rest;
  if (rest.length !== 2 || code.startsWith("--")) { err("Usage: node scripts/own.mjs <code> <deskId> [--force] [--data <dir>]"); return 1; }
  if (!existsSync(dir)) { err(`No data folder at ${dir}. Run this where the server runs, with the same DATA_DIR.`); return 1; }
  const up = code.toUpperCase();
  if (!/^[A-Z0-9]{6}$/.test(up)) { err("That is not a table code."); return 1; }
  const file = [join(dir, `${up}.json`), join(dir, "archive", up, `${up}.json`)].find((f) => existsSync(f));
  if (!file) { err(`No saved table has the code ${up}.`); return 1; }
  let table;
  try { table = JSON.parse(readFileSync(file, "utf8")); } catch { err(`The save for ${up} could not be read; nothing was changed.`); return 1; }
  if (!table || typeof table !== "object" || table.code !== up) { err(`The save for ${up} is not a table's save; nothing was changed.`); return 1; }
  const desks = createDesks({ dir, log() {} });
  if (!desks.has(deskId)) { err("No desk has that id. (Run node scripts/desk-rescue.mjs to list the desks.)"); return 1; }
  const was = typeof table.owner === "string" ? table.owner : desks.owner(up);
  if (was && !force) { err(`Table ${up} already has an owner${was === deskId ? " (that desk)" : ""}. Use --force to change it.`); return 1; }
  try {
    if (!desks.addTable(deskId, up)) { err("That desk could not take the table (no room for another table); nothing was changed."); return 1; }
    table.owner = deskId;
    const mode = statSync(file).mode & 0o777;
    writeFileSync(file + ".tmp", JSON.stringify(table), { mode });
    chmodSync(file + ".tmp", mode);       // a umask can narrow the mode given above
    renameSync(file + ".tmp", file);
    if (was && was !== deskId) desks.removeTable(was, up);      // last: a stop before this leaves the old desk listing a table that is no longer its own, which is skipped
  } catch (e) { err(`The change could not be written (${String(e?.code ?? "error").slice(0, 40)}).`); return 1; }
  out(`Table ${up} now belongs to desk ${deskId}. Start the server again if you stopped it.`);
  return 0;
}
if (process.argv[1] === fileURLToPath(import.meta.url)) process.exit(main());
