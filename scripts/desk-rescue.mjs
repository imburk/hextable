// The way back in for a DM who has lost every device (docs/specs/dm-desks.md): run on the host, in the server's own environment so it sees the same DATA_DIR.
//   node scripts/desk-rescue.mjs                 list the desks by their tables
//   node scripts/desk-rescue.mjs --table ABC123  write a rescue request for the desk that owns that table (or --desk <id>; with only one desk, no flag is needed)
// A request is one file beside the store, good for five minutes and one use; the printed 9-digit code is typed on a new device like any pairing code.
// The file holds a salted hash of the code and the desk id, never the code. Nothing is left standing once it is used or has expired.
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { existsSync, readFileSync } from "node:fs";
import { createDesks, PAIR_TTL_MS } from "../packages/server/src/desks.js";

export function main(argv = process.argv.slice(2), env = process.env, out = (l) => console.log(l), err = (l) => console.error(l)) {
  const arg = (name) => { const i = argv.indexOf(`--${name}`); return i >= 0 ? argv[i + 1] : undefined; };
  const dir = arg("data") ?? env.DATA_DIR ?? join(process.cwd(), "data");
  if (!existsSync(dir)) { err(`No data folder at ${dir}. Run this where the server runs, with the same DATA_DIR.`); return 1; }
  const desks = createDesks({ dir, readOnly: true, log() {} });      // read-only: an unreadable desks.json is never moved aside by this script
  const name = (code) => { try { const t = JSON.parse(readFileSync(join(dir, `${code}.json`), "utf8")); return t?.world?.data?.world?.name ?? null; } catch { return null; } };
  const describe = (id) => `${id}: ${desks.tables(id).map((c) => `${c}${name(c) ? ` (${name(c)})` : ""}`).join(", ") || "no tables"}`;
  const ids = desks.ids();
  if (!ids.length) { err("There are no desks in this data folder."); return 1; }
  let id = arg("desk");
  const table = arg("table")?.toUpperCase();
  if (table) id = desks.owner(table) ?? undefined;
  if (id === undefined && ids.length === 1 && !argv.length) id = ids[0];
  if (id === undefined && (arg("desk") || table)) { err("No desk matches that."); return 1; }
  if (id === undefined) {
    out("Desks and their tables (choose one with --table CODE or --desk ID):");
    for (const x of ids) out(`  ${describe(x)}`);
    return 0;
  }
  if (!desks.has(id)) { err("No desk matches that."); return 1; }
  let made;
  try { made = desks.rescueRequest(id); } catch { err("The rescue request could not be written."); return 1; }
  out(`Desk ${describe(id)}`);
  out(`Pairing code: ${made.code}`);
  out(`Type it on the new device under "Use a code". It works once, for ${Math.round(PAIR_TTL_MS / 60000)} minutes.`);
  return 0;
}
if (process.argv[1] === fileURLToPath(import.meta.url)) process.exit(main());
