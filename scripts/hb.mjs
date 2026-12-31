#!/usr/bin/env node
// A small command-line tool for homebrew packs (docs/specs/homebrew.md, Decision 7 and 8, task B12). No dependency.
//
//   node scripts/hb.mjs lint   <pack.json>
//   node scripts/hb.mjs schema <kind|pack>
//   node scripts/hb.mjs read   <pack.json>
//   node scripts/hb.mjs dryrun <pack.json> [--seed n] [--level n] [--slot n] [--runs n] [--events]
//
// Its I/O: it reads the one file it is given (after checking its size, before parsing) and prints plain text. What each command
// says of a pack is `answer` and `schemaText`, which do no I/O of their own and which the tool server (hb-mcp.mjs, task B14)
// uses too; importing this file runs nothing. It holds no check of its own: `lint` is the registry's `loadPack`, `read` is the reader's `readEntry`,
// `dryrun` is `dryRun` and `schema`, which reads no file, is `schemaOf`. Exit status: 0 when all is well, 1 when the pack has problems, 2 when the command was used wrongly.
import { readFileSync, statSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { dryRun } from "../packages/rules/src/content/dryrun.js";
import { READ_KINDS, readEntry } from "../packages/rules/src/content/reader.js";
import { loadPack } from "../packages/rules/src/content/registry.js";
import { HOMEBREW_ENTRY_KINDS, HOMEBREW_LIMITS } from "../packages/rules/src/content/schema.js";
import { KIND_NAMES, schemaOf } from "../packages/rules/src/content/shapes.js";
import { MARKET_FORMAT, lintMarket } from "../packages/rules/src/market.js";
import { marketEnv } from "../packages/rules/src/engine.js";

const USAGE = `Usage:
  node scripts/hb.mjs lint   <pack.json>     check a pack (or a market document) with the table's own checks
  node scripts/hb.mjs read   <pack.json>     say in words what each entry of a pack does (spells, monsters, items, feats,
                                             weapons, armour and objects)
  node scripts/hb.mjs dryrun <pack.json> [--seed n] [--level n] [--slot n] [--runs n] [--events]
                                             cast each spell in a small game of its own
  node scripts/hb.mjs schema <kind|pack>     print the JSON Schema of one kind of entry (spell, monster, item, ...) or of
                                             a whole pack; it is structural, and \`lint\` is the judge
Exit status: 0 all well, 1 problems found, 2 wrong use.`;
const VALUE = { "--seed": "seed", "--level": "level", "--slot": "slot", "--runs": "runs" };

const out = (s = "") => process.stdout.write(`${s}\n`);
const err = (s = "") => process.stderr.write(`${s}\n`);
const usage = (why) => { if (why) err(why); err(USAGE); return 2; };

// The file's text, or a problem. Its size is read first; a file over the pack limit is never opened.
function load(path) {
  let size;
  try { const st = statSync(path); if (!st.isFile()) return { problems: [`${path}: is not a file`] }; size = st.size; }
  catch (e) { return { problems: [`${path}: cannot be read (${e.code ?? e.message})`] }; }
  if (size > HOMEBREW_LIMITS.packBytes) return { problems: [`${path}: is ${size} bytes; a pack may be at most ${HOMEBREW_LIMITS.packBytes} bytes`] };
  try { return { text: readFileSync(path, "utf8") }; } catch (e) { return { problems: [`${path}: cannot be read (${e.code ?? e.message})`] }; }
}

// The document as a market document, if it says it is one; otherwise null (and the pack check reads it).
function marketOf(input) {
  try { const d = typeof input === "string" ? JSON.parse(input) : input; return d && typeof d === "object" && !Array.isArray(d) && d.format === MARKET_FORMAT ? d : null; } catch { return null; }
}

function options(args) {
  const o = {}, files = [];
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a === "--events") o.events = true;
    else if (VALUE[a]) {
      const v = args[++i];
      if (!/^\d{1,10}$/.test(v ?? "")) return { bad: `${a} needs a whole number` };
      o[VALUE[a]] = Number(v);
    } else if (a.startsWith("--")) return { bad: `unknown option ${a}` };
    else files.push(a);
  }
  return { o, files };
}

// The name of a pack's list for one kind: armour "armour", species "species", subclasses "subclasses", the rest with an s.
export const listOf = (k) => (k === "armour" || k === "species" ? k : k.endsWith("s") ? `${k}es` : `${k}s`);

// The JSON Schema of a kind or of a pack, as text; null for a kind there is none of.
export const schemaText = (kind) => (typeof kind === "string" && (kind === "pack" || Object.hasOwn(KIND_NAMES, kind)) ? JSON.stringify(schemaOf(kind), null, 2) : null);

// What `lint`, `read` or `dryrun` says of one document: `input` is a file's text, or the document itself (the tool server has
// it parsed). Each line goes to `out` or `err`; the answer is the exit status, 0 or 1.
export function answer(cmd, input, o, { out, err }) {
  const problems = (list) => { for (const p of list) err(`problem: ${p}`); return 1; };
  // A market document (docs/specs/shops.md: `format: "hextable-market"`) is not a content pack: it has its own check, the one the table runs on import (#937).
  const market = marketOf(input);
  if (market) {
    if (cmd !== "lint") { err(`problem: this is a market document: \`lint\` checks it; \`${cmd}\` reads content packs only`); return 1; }
    const bad = lintMarket(market, marketEnv());
    if (bad.length) return problems(bad);
    const n = (k) => (Array.isArray(market[k]) ? market[k].length : 0);
    out(`${market.name ?? market.id}: ok (a market: ${n("lists")} lists, ${n("stores")} stores, ${n("loot")} loot)`);
    return 0;
  }
  const checked = loadPack(input);                        // the registry's check: budget, strict lint, ids, the work ceiling
  if (!checked.ok) return problems(checked.problems);
  const pack = typeof input === "string" ? JSON.parse(input) : input, spells = Array.isArray(pack.spells) ? pack.spells : [];
  if (cmd === "lint") {
    const kinds = Object.keys(pack).filter((k) => Array.isArray(pack[k]) && pack[k].length).map((k) => `${pack[k].length} ${k}`);
    out(`${pack.pack?.name ?? pack.pack?.id}: ok (${kinds.join(", ") || "no entries"})`);
    return 0;
  }
  // `read` reads every kind of entry a pack can hold, in the order of READ_KINDS (their lists: `listOf`).
  const readable = READ_KINDS.flatMap((k) => (Array.isArray(pack[listOf(k)]) ? pack[listOf(k)].map((e) => [k, e]) : []));
  if (cmd === "read" ? !readable.length : !spells.length) { err("problem: the pack has no " + (cmd === "read" ? "spells, monsters, items, feats, weapons, armour, objects, subclasses or species to read" : "spells to try")); return 1; }
  let bads = 0;
  if (cmd === "read") {
    for (const [kind, e] of readable) {
      const r = readEntry(kind, e);
      out(`${r.title} [${r.tier ?? "no tier"}]`);
      for (const l of r.lines) out(`  ${l}`);
      for (const d of r.doesNot) out(`  The DM does: ${d}`);
      if (r.text) out(`  Author's text: "${r.text}"`);
      for (const p of r.problems) { err(`problem: ${e.id}: ${p}`); bads++; }
      out();
    }
    return bads ? 1 : 0;
  }
  for (const e of spells) {
    const r = dryRun("spell", e, { pack, ...o });
    if (!r.ok) { for (const p of r.problems) err(`problem: ${e.id}: ${p}`); bads++; continue; }
    out(`== ${r.name} (seed ${r.seed})`);
    out(r.summary.text);
    if (o.events) for (const ev of r.events) out(`  ${JSON.stringify(ev)}`);
    out();
  }
  return bads ? 1 : 0;
}

export function main(argv) {
  const [cmd, ...rest] = argv;
  if (cmd === "schema") {
    const text = rest.length === 1 ? schemaText(rest[0]) : null;
    if (text === null) return usage(`schema takes one kind: pack, ${HOMEBREW_ENTRY_KINDS.join(", ")}`);
    out(text);
    return 0;
  }
  if (!["lint", "read", "dryrun"].includes(cmd)) return usage(cmd ? `unknown command "${String(cmd).slice(0, 40)}"` : "");
  const { o, files, bad } = options(rest);
  if (bad) return usage(bad);
  if (files.length !== 1) return usage("give one pack file");
  if (cmd !== "dryrun" && Object.keys(o).length) return usage(`${cmd} takes no options`);
  const f = load(files[0]);
  if (f.problems) { for (const p of f.problems) err(`problem: ${p}`); return 1; }
  return answer(cmd, f.text, o, { out, err });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.stdout.on("error", (e) => { if (e.code !== "EPIPE") throw e; process.exit(process.exitCode ?? 0); });   // `| head` closes the pipe: not an error
  process.exitCode = main(process.argv.slice(2));
}
