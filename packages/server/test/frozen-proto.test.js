// The server freezes what every object inherits (#1401, review of 2026-12-06, A1's second line; #1411, DEBT T183 (2)): `Object.prototype`, `Function.prototype` and
// `Array.prototype` at start, so a write to a name on them throws in strict mode instead of changing every object in the process. A test that forces an engine throw
// defines `push` on the one timeline with Object.defineProperty, which a frozen Array.prototype allows (an assignment would meet the "override mistake").
// 1. the real entry point freezes them (in a child, as the server runs); 2. a table is played in a process where they are frozen: the "override mistake" would show
// as a TypeError from some assignment of `toString`, `constructor`, `valueOf` and the like to a plain object.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { after, test } from "node:test";

const INDEX = pathToFileURL(fileURLToPath(new URL("../src/index.js", import.meta.url))).href;
const TABLES = pathToFileURL(fileURLToPath(new URL("../src/tables.js", import.meta.url))).href;
const ENGINE = pathToFileURL(fileURLToPath(new URL("../../rules/src/engine.js", import.meta.url))).href;
const dirs = [];
after(() => { for (const d of dirs) rmSync(d, { recursive: true, force: true }); });

// Run a script as an ES module in a child of its own; the module's last line of output is JSON.
function child(source, env = {}) {
  const data = mkdtempSync(join(tmpdir(), "hextable-frozen-"));
  dirs.push(data);
  const r = spawnSync(process.execPath, ["--input-type=module", "-e", source], { env: { ...process.env, NODE_OPTIONS: "", ...env, PORT: "0", DATA_DIR: data }, encoding: "utf8", timeout: 60_000 });
  assert.equal(r.status, 0, `child failed: ${r.stderr.slice(0, 600)}`);
  return JSON.parse(r.stdout.trim().split("\n").at(-1));
}

test("the server's entry point freezes Object.prototype, Function.prototype and Array.prototype, and a write to a name on them throws", () => {
  const out = child(`
    await import(${JSON.stringify(INDEX)});
    const tries = {};
    const attempt = (k, f) => { try { f(); tries[k] = "wrote"; } catch (e) { tries[k] = e.constructor.name; } };
    attempt("toString on a plain object", () => { "use strict"; const o = {}; o.toString = () => "x"; });
    attempt("valueOf on a plain object", () => { "use strict"; const o = {}; o.valueOf = () => 1; });
    attempt("a new name on Object.prototype", () => { "use strict"; Object.prototype.hidden = true; });
    attempt("a name on Function.prototype", () => { "use strict"; Function.prototype.tag = 1; });
    attempt("a name on Array.prototype", () => { "use strict"; Array.prototype.tag = 1; });
    attempt("push on an array", () => { "use strict"; const a = []; a.push = () => 0; });
    attempt("an ordinary name on a plain object", () => { "use strict"; const o = {}; o.hidden = true; o.name = "ok"; });
    attempt("push defined on one array", () => { "use strict"; const a = []; Object.defineProperty(a, "push", { value: () => 0, configurable: true }); if (a.push() !== 0 || [].push(1) !== 1) throw new Error("not that array alone"); });
    console.log(JSON.stringify({ object: Object.isFrozen(Object.prototype), fn: Object.isFrozen(Function.prototype), array: Object.isFrozen(Array.prototype), tries }));
    process.exit(0);`);
  assert.equal(out.object, true, "Object.prototype is frozen");
  assert.equal(out.fn, true, "Function.prototype is frozen");
  assert.equal(out.array, true, "Array.prototype is frozen");
  assert.deepEqual(out.tries, {
    "toString on a plain object": "TypeError", "valueOf on a plain object": "TypeError", "a new name on Object.prototype": "TypeError", "a name on Function.prototype": "TypeError",
    "a name on Array.prototype": "TypeError", "push on an array": "TypeError",
    "an ordinary name on a plain object": "wrote", "push defined on one array": "wrote",
  });
});

test("a table is hosted, joined and played in a process where those prototypes are frozen, and nothing throws", () => {
  const out = child(`
    Object.freeze(Object.prototype); Object.freeze(Function.prototype); Object.freeze(Array.prototype);
    const { createTables } = await import(${JSON.stringify(TABLES)});
    const { current } = await import(${JSON.stringify(ENGINE)});
    const tables = createTables({ seed: () => 5 });
    const mk = () => { const c = { got: [] }; c.session = tables.connect({ send(m) { c.got.push(m); } }); c.say = (m) => c.session.receive(m); return c; };
    const dm = mk(), pat = mk();
    dm.say({ t: "host", name: "Dana" });
    const code = dm.got.find((m) => m.t === "welcome").code;
    pat.say({ t: "join", code, name: "Pat" });
    dm.say({ t: "approve", userId: pat.got.find((m) => m.t === "welcome").userId, ok: true });
    const act = (who, action) => who.say({ t: "act", action });
    const st = () => tables.get(code).state;
    act(pat, { type: "claim", entity: "rogue", user: "x", userName: "Pat" });
    act(dm, { type: "spawn", monster: "goblin-warrior", at: { q: 0, r: 0 }, name: "Gob" });
    act(dm, { type: "setSheet", sheet: { name: "Una", class: "fighter", level: 1, abilities: { str: 12, dex: 14, con: 14, int: 17, wis: 12, cha: 10 }, skills: ["athletics", "perception"], weapons: ["longsword"], choices: { "fighting-style": "defense" } } });
    act(dm, { type: "handout", handout: { title: "A map", text: "X marks it" } });
    act(dm, { type: "setting", key: "sight", value: "los" });
    const gob = Object.values(st().entities).find((e) => e.name === "Gob");
    act(dm, { type: "startEncounter", center: gob.pos, radius: 30 });
    for (let i = 0; i < 6; i++) { const c = current(st()); if (c) act(dm, { type: "endTurn", actor: typeof c === "string" ? c : c.id }); }
    act(dm, { type: "endEncounter" });
    pat.say({ t: "sync" });
    const errors = [...dm.got, ...pat.got].filter((m) => m.t === "error").map((m) => m.error);
    console.log(JSON.stringify({ updates: dm.got.filter((m) => m.t === "update").length, started: !!st().encounter || st().timeline.length > 0, errors, frozen: Object.isFrozen(Object.prototype) }));
    process.exit(0);`);
  assert.equal(out.frozen, true);
  assert.ok(out.updates >= 5, `${out.updates} updates`);
  assert.deepEqual(out.errors, [], "every action was answered by the rules, none by a crash");
});

test("a crash report keeps an action whose keys are names on Object.prototype, with the prototype frozen (#1401 review)", () => {
  const CRASHES = pathToFileURL(fileURLToPath(new URL("../src/crashes.js", import.meta.url))).href;
  const out = child(`
    const { scrubAction } = await import(${JSON.stringify(CRASHES)});
    Object.freeze(Object.prototype); Object.freeze(Function.prototype); Object.freeze(Array.prototype);
    const a = JSON.parse('{"type":"x","constructor":1,"toString":"t","valueOf":{"hasOwnProperty":2},"__proto__":{"y":3}}');
    const s = scrubAction(a, []);
    console.log(JSON.stringify({ keys: Object.keys(s.action ?? s), proto: Object.getPrototypeOf(s.action ?? s) === Object.prototype, json: JSON.stringify(s.action ?? s) }));
  `);
  assert.deepEqual(out.keys, ["type", "constructor", "toString", "valueOf", "__proto__"]);
  assert.equal(out.proto, true);
  assert.equal(out.json, '{"type":"x","constructor":1,"toString":"t","valueOf":{"hasOwnProperty":2},"__proto__":{"y":3}}');
});
