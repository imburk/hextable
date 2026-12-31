#!/usr/bin/env node
// The homebrew tool server (docs/specs/homebrew.md, Decisions 7 and 8, task B14): the four functions of hb.mjs as tools of a
// stdio server in the style of the Model Context Protocol, so a DM's AI chat client can check an entry while they write it.
//
//   node scripts/hb-mcp.mjs       JSON-RPC 2.0, one message a line, on stdin and stdout; logs go to stderr
//
// Tools: lintEntry, readEntry, dryRunSpell, schemaOf. No check is written here: each answer is hb.mjs's `answer` or
// `schemaText`, so it is what the command line prints. No file, no network, no library: the arguments are the only input.
// A problem in a pack is a normal result marked `isError`; only a bad message or bad arguments are protocol errors.
import { answer, listOf, schemaText } from "./hb.mjs";
import { READ_KINDS } from "../packages/rules/src/content/reader.js";
import { HOMEBREW_ENTRY_KINDS, HOMEBREW_LIMITS } from "../packages/rules/src/content/schema.js";
import { KIND_NAMES } from "../packages/rules/src/content/shapes.js";

const MAX_LINE = HOMEBREW_LIMITS.packBytes;          // a longer message is refused before it is parsed
const VERSIONS = ["2025-11-25", "2025-06-18", "2025-03-26", "2024-11-05"];   // newest first
const WHOLE_MAX = 9999999999;                        // hb.mjs takes a whole number of up to ten digits

console.log = console.info = console.debug = console.error;   // stdout carries protocol messages only

class Refused extends Error { constructor(code, message) { super(message); this.code = code; } }
const badArgs = (why) => new Refused(-32602, `Invalid params: ${why}`);
const isObj = (x) => x !== null && typeof x === "object" && !Array.isArray(x);
const short = (x) => String(x).slice(0, 80);

// ---------- the tools ----------
const PACK = { type: "object", description: "A whole pack document (format \"hextable-pack\", v 1), or for lintEntry a market document. Give `pack` or `entry`, not both." };
const ENTRY = { type: "object", description: "One entry of a pack on its own. It is checked in a pack of its own, named for the pack its `source` (\"homebrew:<pack id>\") says. An entry that names another entry of its pack needs `pack`." };
const KIND = { type: "string", enum: [...READ_KINDS], description: "What `entry` is. Needed with `entry`, not used with `pack`." };
const whole = (description) => ({ type: "integer", minimum: 0, description });
const object = (properties, required) => ({ type: "object", properties, ...(required ? { required } : {}), additionalProperties: false });

const TOOLS = [
  { name: "lintEntry", description: "Check a homebrew entry or pack against the game's own rules. Answers \"ok\" or the problems, in plain sentences.",
    inputSchema: object({ pack: PACK, entry: ENTRY, kind: KIND }) },
  { name: "readEntry", description: "Say in words what each entry of a homebrew pack does in the game, and what is left to the DM. Show this reading to the DM to approve.",
    inputSchema: object({ pack: PACK, entry: ENTRY, kind: KIND }) },
  { name: "dryRunSpell", description: "Cast a homebrew spell (or every spell of a pack) in a throw-away game of its own, once and then again with further seeds.",
    inputSchema: object({ pack: PACK, entry: { ...ENTRY, description: "One spell on its own. A spell that names another entry of its pack needs `pack`." },
      seed: whole("The seed of the dice; 1 if left out."), level: whole("The caster's level, 1 to 20."), slot: whole("The spell slot, 1 to 9."),
      runs: whole("How many casts, at most 200."), events: { type: "boolean", description: "Also list the events of the first cast." } }) },
  { name: "schemaOf", description: "The JSON Schema of one kind of entry, or of a whole pack. It is structural: lintEntry is the judge. Read it before writing an entry.",
    inputSchema: object({ kind: { type: "string", enum: ["pack", ...Object.keys(KIND_NAMES)] } }, ["kind"]) },
];

// A lone entry goes through the same checks as a pack's: it is put in a pack of its own (as `dryRun` does with a lone spell).
const SOURCE = /^homebrew:([a-z0-9]+(-[a-z0-9]+)*)$/;
function packOfOne(kind, entry) {
  const id = SOURCE.exec(typeof entry.source === "string" ? entry.source : "")?.[1] ?? "my-pack";
  return { format: "hextable-pack", v: 1, pack: { id, name: "One entry", version: 1, license: "CC0, by the author", attribution: "Written by the author." }, [listOf(kind)]: [entry] };
}

// The document a call is about. A `pack` given as text is read as hb.mjs reads a file's text.
function documentOf(args, kindOfEntry) {
  const { pack, entry } = args;
  if ((pack === undefined) === (entry === undefined)) throw badArgs("give `pack` or `entry`, one of the two");
  if (pack !== undefined) {
    if (args.kind !== undefined) throw badArgs("`kind` goes with `entry`, not with `pack`");
    if (!isObj(pack) && typeof pack !== "string") throw badArgs("`pack` is a JSON object");
    return pack;
  }
  if (!isObj(entry)) throw badArgs("`entry` is a JSON object");
  const kind = kindOfEntry ?? args.kind;
  if (!READ_KINDS.includes(kind)) throw badArgs(`\`entry\` needs a \`kind\`: ${READ_KINDS.join(", ")}`);
  return packOfOne(kind, entry);
}

const result = (texts, isError) => ({ content: texts.filter(Boolean).map((text) => ({ type: "text", text })), isError });

// What hb.mjs would print: standard output first, then the problems, each only when there is some.
function run(cmd, doc, options) {
  const out = [], err = [];
  const code = answer(cmd, doc, options, { out: (s = "") => out.push(`${s}\n`), err: (s = "") => err.push(`${s}\n`) });
  return result([out.join(""), err.join("")], code !== 0);
}

function callTool(name, args) {
  const tool = TOOLS.find((t) => t.name === name);
  if (!tool) throw new Refused(-32602, `Unknown tool: ${short(name)}`);
  if (!isObj(args)) throw badArgs("`arguments` is an object");
  const known = tool.inputSchema.properties;
  for (const k of Object.keys(args)) if (!Object.hasOwn(known, k)) throw badArgs(`${name} takes no "${short(k)}"`);
  if (name === "schemaOf") {
    const text = schemaText(args.kind);
    if (text === null) throw badArgs(`schema takes one kind: pack, ${HOMEBREW_ENTRY_KINDS.join(", ")}`);
    return result([`${text}\n`], false);
  }
  if (name === "lintEntry") return run("lint", documentOf(args), {});
  if (name === "readEntry") return run("read", documentOf(args), {});
  const options = {};
  for (const k of ["seed", "level", "slot", "runs"]) {
    if (args[k] === undefined) continue;
    if (!Number.isInteger(args[k]) || args[k] < 0 || args[k] > WHOLE_MAX) throw badArgs(`\`${k}\` needs a whole number`);
    options[k] = args[k];                             // its range is `dryRun`'s to judge
  }
  if (args.events !== undefined && typeof args.events !== "boolean") throw badArgs("`events` is true or false");
  if (args.events) options.events = true;
  return run("dryrun", documentOf(args, "spell"), options);
}

// ---------- the protocol ----------
function answerTo(method, params) {
  if (method === "initialize") {
    const asked = params?.protocolVersion;
    return { protocolVersion: VERSIONS.includes(asked) ? asked : VERSIONS[0], capabilities: { tools: {} }, serverInfo: { name: "hextable-homebrew", version: "1.0.0" } };
  }
  if (method === "ping") return {};
  if (method === "tools/list") return { tools: TOOLS };
  if (method === "tools/call") {
    if (!isObj(params) || typeof params.name !== "string") throw badArgs("tools/call needs a tool `name`");
    return callTool(params.name, params.arguments ?? {});
  }
  throw new Refused(-32601, `Method not found: ${short(method)}`);
}

const send = (id, body) => process.stdout.write(`${JSON.stringify({ jsonrpc: "2.0", id, ...body })}\n`);
const fail = (id, code, message) => send(id, { error: { code, message } });
const tooLong = () => fail(null, -32600, `Invalid Request: a message may be at most ${MAX_LINE} bytes`);

function handle(line) {
  const text = line.toString("utf8");
  if (!text.trim()) return;
  let msg;
  try { msg = JSON.parse(text); } catch { return fail(null, -32700, "Parse error"); }
  const idOk = isObj(msg) && (msg.id === null || typeof msg.id === "string" || typeof msg.id === "number");
  const id = idOk ? msg.id : null;
  // A reply to a request: this server sends none, so there is nothing to do with it (and an error is not answered with an error).
  if (isObj(msg) && msg.method === undefined && (Object.hasOwn(msg, "result") || Object.hasOwn(msg, "error"))) return;
  if (!isObj(msg) || msg.jsonrpc !== "2.0" || typeof msg.method !== "string" || (Object.hasOwn(msg, "id") && !idOk)) return fail(id, -32600, "Invalid Request");
  if (!Object.hasOwn(msg, "id")) return;              // a notification (notifications/initialized) is never answered
  try { send(id, { result: answerTo(msg.method, msg.params) }); }
  catch (e) {
    if (e instanceof Refused) return fail(id, e.code, e.message);
    console.error(`hb-mcp: ${e?.stack ?? e}`);
    fail(id, -32603, "Internal error");
  }
}

// ---------- the lines ----------
// Bytes are cut at the newline before they are decoded (a newline is never part of a longer UTF-8 character), so a message or a
// character split between two chunks is read whole. The limit holds while a line is still arriving: what is past it is dropped.
let parts = [], size = 0, dropping = false;

function endLine() {
  let line = Buffer.concat(parts, size);
  parts = []; size = 0;
  if (line.at(-1) === 13) line = line.subarray(0, -1);
  if (line.length > MAX_LINE) return tooLong();
  handle(line);
}

process.stdin.on("data", (chunk) => {
  for (let from = 0; from < chunk.length;) {
    const nl = chunk.indexOf(10, from), end = nl < 0 ? chunk.length : nl;
    if (!dropping) {
      parts.push(chunk.subarray(from, end));
      size += end - from;
      if (size > MAX_LINE + 1) { parts = []; size = 0; dropping = true; tooLong(); }   // the + 1 is a carriage return
    }
    if (nl < 0) break;
    if (dropping) dropping = false; else endLine();
    from = nl + 1;
  }
});
process.stdin.on("end", () => { if (size) endLine(); });     // the process then ends by itself, with status 0, once stdout is written
process.stdin.on("error", (e) => console.error(`hb-mcp: stdin: ${e.message}`));
process.stdout.on("error", (e) => { if (e.code !== "EPIPE") throw e; process.exit(0); });
