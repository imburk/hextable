// The operator's commands, run on the server's own disk (docs/specs/homebrew.md, Decision 3, "Operator controls"). No route and no message
// does any of this.
//
//   node scripts/ops.mjs packs list <table code>                  [--data DIR]    what homebrew the table holds
//   node scripts/ops.mjs packs delete <table code> [<pack id>]    [--data DIR]    delete one pack, or all of them
//
// DIR is the server's DATA_DIR (default: the DATA_DIR environment setting, else ./data). `delete` writes a request beside the table's save
// (<code>.takedown.json) and the server does it: within a few seconds if it is running, else when it next starts. The server removes the
// packs even while the game uses them (creatures made from them keep their own copies), tells the table, clears the DM's undo history and
// removes the journals that held them. Older backups (BACKUP_DIR) still hold the packs: delete or expire them yourself.
import { existsSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const USAGE = "Use: node scripts/ops.mjs packs list <table code> [--data DIR]\n     node scripts/ops.mjs packs delete <table code> [<pack id>] [--data DIR]";
const KINDS = ["spells", "monsters", "items", "feats", "weapons", "armour", "objects", "subclasses", "species"];
const plain = (v) => String(v ?? "").replace(/[\u0000-\u001f\u007f-\u009f]/g, " ").slice(0, 80);       // a pack's own text is not written to a terminal as it is

export function main(argv = process.argv.slice(2), env = process.env, out = (l) => console.log(l), err = (l) => console.error(l)) {
  const args = [...argv], at = args.indexOf("--data");
  let dir = env.DATA_DIR || "data";
  if (at >= 0) { dir = args[at + 1]; args.splice(at, 2); }
  const [what, verb, rawCode, packId, ...more] = args;
  const code = String(rawCode ?? "").toUpperCase();
  if (what !== "packs" || !["list", "delete"].includes(verb) || !dir || !/^[A-Z0-9]{6}$/.test(code) || more.length || (verb === "list" && packId !== undefined)) { err(USAGE); return 2; }
  const save = [join(dir, `${code}.json`), join(dir, "archive", code, `${code}.json`)].find(existsSync);
  if (!save) { err(`No table ${code} in ${resolve(dir)}. Set --data to the server's DATA_DIR.`); return 1; }
  let table;
  try { table = JSON.parse(readFileSync(save, "utf8")); } catch (e) { err(`The save of table ${code} could not be read: ${e.message}`); return 1; }
  const packs = (Array.isArray(table.packs) ? table.packs : []).filter((p) => typeof p?.id === "string");
  // Adventure modules' kept copies beside the save carry the packs they came with, also one the table has removed since: the server strips those too.
  const carried = [];
  for (const alias of Object.keys(table.state?.campaign?.modules ?? {})) {
    if (!/^[a-z0-9-]+$/i.test(alias)) continue;
    let kept;
    try { kept = JSON.parse(readFileSync(join(dirname(save), `${code}.modules`, `${alias}.json`), "utf8")).data?.homebrew; } catch { continue; }       // none, or unreadable: the server cannot read it either
    for (const d of Array.isArray(kept) ? kept : []) {
      const id = d?.pack?.id;
      if (typeof id === "string" && !packs.some((p) => p.id === id) && !carried.some((p) => p.id === id)) carried.push({ id, version: d.pack.version, data: d, carried: true });
    }
  }
  const describe = (p) => {
    const held = KINDS.filter((k) => Array.isArray(p.data?.[k]) && p.data[k].length).map((k) => `${k} ${p.data[k].length}`).join(", ");
    return `  ${plain(p.id)}  version ${plain(p.version)}  "${plain(p.data?.pack?.name)}"${p.enabled === false ? " (switched off)" : ""}${p.carried ? " (only in an adventure module's kept copy)" : ""}: ${held || "nothing"}`;
  };
  if (verb === "list") {
    out(packs.length ? `Table ${code} holds ${packs.length} pack${packs.length === 1 ? "" : "s"}:` : `Table ${code} holds no packs.`);
    for (const p of [...packs, ...carried]) out(describe(p));
    return 0;
  }
  const going = [...packs, ...carried].filter((p) => packId === undefined || p.id === packId);
  if (!going.length) { err(packId === undefined ? `Table ${code} holds no packs: nothing to delete.` : `Table ${code} holds no pack "${plain(packId)}".`); return 1; }
  const request = join(dir, `${code}.takedown.json`);
  let waiting = null;
  try { waiting = JSON.parse(readFileSync(request, "utf8")).packs; } catch { /* none waiting */ }
  const asked = packId === undefined || waiting === "all" ? "all" : [...new Set([...(Array.isArray(waiting) ? waiting : []), packId])];
  try {
    writeFileSync(`${request}.tmp`, JSON.stringify({ packs: asked, at: new Date().toISOString() }));
    renameSync(`${request}.tmp`, request);
  } catch (e) { err(`The request could not be written: ${e.message}`); return 1; }
  out(`Asked the server to delete from table ${code}:`);
  for (const p of going) out(describe(p));
  out("A running server does it within a few seconds; a stopped one when it next starts. Older backups still hold these packs.");
  return 0;
}
if (process.argv[1] === fileURLToPath(import.meta.url)) process.exit(main());
