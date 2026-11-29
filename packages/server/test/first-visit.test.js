// A crossing into a place nobody has visited (#968; docs/specs/rules-expansion.md, C4 decision 7): the table server lends the engine the world
// pack's map of it (`ctx.nodeMap`), and keeps the maps it lent with the journal line, so the journal replays to the same game and a table
// saved and read again is the same game. A line without them cannot be replayed, which is why they are kept.
import assert from "node:assert/strict";
import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { replayGame } from "../../../scripts/replay.mjs";
import { riverPack } from "../../rules/test/fixtures/world-pack.js";
import { nodeMapOf } from "../../rules/src/worldpack.js";
import { createJournal, hashState } from "../src/journal.js";
import { createAssets } from "../src/assets.js";
import { createTables, worldAssets } from "../src/tables.js";

const dirs = [];
after(() => { for (const d of dirs) rmSync(d, { recursive: true, force: true }); });
const KEY = "0123456789abcdef".repeat(4);

function pack() {
  const p = riverPack();
  for (const [node, sigil] of [["tavern", "Sun over wave"], ["keep", "Three owls"]]) {
    const m = p.maps[p.nodes.find((n) => n.id === node).map], at = m.starts[0];
    m.objects.push({ id: "ring", def: "teleportation-circle", at: { q: at.q, r: at.r }, level: "ground", state: "inscribed" });
    m.entries.push({ id: "circle", name: "The circle", kind: "circle", object: "ring", sigil });
    m.starts.push({ q: at.q, r: at.r, level: "ground", entry: "circle" });
  }
  return p;
}
function client(tables) {
  const got = [];
  const session = tables.connect({ send: (m) => got.push(JSON.parse(JSON.stringify(m))) });
  return { got, say: (m) => session.receive(m), last: (t) => got.findLast((m) => m.t === t) };
}
// A table at the keep, the tavern in the pack and visited by nobody, the wizard knowing its sigil; then the portal is cast and the fighter steps in.
function played(opts = {}) {
  const dir = mkdtempSync(join(tmpdir(), "hextable-firstvisit-"));
  dirs.push(dir);
  let saved = null;
  const journal = createJournal({ dir });
  const tables = createTables({ seed: () => 5, key: () => KEY, journal, save: (t) => { saved = JSON.stringify(t); }, ...worldAssets(() => createAssets({ dir: join(dir, "assets") })) });
  const dm = client(tables);
  dm.say({ t: "host", name: "Dana" });
  const code = dm.last("welcome").code, table = tables.get(code);
  dm.say({ t: "world", pack: pack() });
  assert.equal(dm.last("error")?.error, undefined);
  Object.assign(table.state.entities.wizard, { level: 9, spells: [...table.state.entities.wizard.spells, "teleportation-circle"], slots: { 5: 2 }, slotsMax: { 5: 2 } });
  const act = (action) => { const n = dm.got.length; dm.say({ t: "act", action }); const e = dm.got.slice(n).find((m) => m.t === "error"); assert.equal(e?.error, undefined, `${action.type} was refused: ${e?.error}`); };
  act({ type: "setting", key: "autoEngage", value: false });
  act({ type: "loadMap", node: "keep", entry: "gate" });
  act({ type: "sigil", who: "wizard", node: "tavern", entry: "circle" });
  act({ type: "place", actor: "wizard", to: { q: -8, r: 3 } });
  act({ type: "place", actor: "fighter", to: { q: -10, r: 3 } });
  act({ type: "cast", actor: "wizard", spell: "teleportation-circle", slot: 5, node: "tavern", entry: "circle", at: { q: -9, r: 3 } });
  assert.ok(!table.state.parked?.tavern, "nobody has visited the tavern");
  act({ type: "move", actor: "fighter", to: { q: -9, r: 3 } });
  return { dir, code, table, tables, saved: () => saved, dm, act, journal };
}
const read = (dir, name) => readFileSync(join(dir, name), "utf8");
const filesOf = (dir, code, ext) => readdirSync(dir).filter((n) => n.startsWith(`${code}.journal.`) && n.endsWith(ext)).sort();

test("a party that steps into a portal to a place nobody has visited arrives there, with the pack's map", () => {
  const c = played();
  assert.equal(c.table.state.place, "tavern");
  assert.equal(c.table.state.entities.fighter.pos !== undefined, true);
  assert.ok(c.table.state.parked.keep, "the keep is parked behind it");
  assert.deepEqual(c.table.state.map.name, JSON.parse(JSON.stringify(c.table.world.data.maps["tavern-map"])).name);
});

test("the journal keeps the map it lent, replays to the same game, and a line without it does not (replay choice (b): the record is self-contained)", async () => {
  const c = played();
  await c.journal.idle();
  const [jf] = filesOf(c.dir, c.code, ".jsonl"), [sf] = filesOf(c.dir, c.code, ".snapshot.json");
  const acts = read(c.dir, jf).split("\n").filter(Boolean).map((l) => JSON.parse(l)).filter((l) => l.k === "act");
  const withMaps = acts.filter((l) => l.maps);
  assert.equal(withMaps.length, 1, "only the crossing carries a map");
  assert.equal(withMaps[0].action.type, "move");
  assert.deepEqual(Object.keys(withMaps[0].maps), ["tavern"]);
  assert.equal(acts.at(-1).maps !== undefined, true);
  const r = replayGame(JSON.parse(read(c.dir, sf)), [{ name: jf, text: read(c.dir, jf) }]);
  assert.equal(r.ok, true, JSON.stringify(r.diverged));
  assert.equal(hashState(r.state), hashState(c.table.state));
  assert.equal(JSON.stringify({ ...r.state, timeline: null }), JSON.stringify({ ...c.table.state, timeline: null }), "the same game, not only the same hash");
  // Without its maps the line replays to a different game: the crossing is not made, and the replay says where it diverges.
  const stripped = read(c.dir, jf).split("\n").filter(Boolean).map((l) => { const o = JSON.parse(l); delete o.maps; return JSON.stringify(o); }).join("\n") + "\n";
  const d = replayGame(JSON.parse(read(c.dir, sf)), [{ name: jf, text: stripped }]);
  assert.equal(d.ok, false);
  assert.equal(d.diverged.n, withMaps[0].n);
});

test("a table saved and read again is the same game, and keeps going from there", () => {
  const c = played();
  const again = createTables({ seed: () => 5, key: () => KEY, load: () => [JSON.parse(c.saved())] }).get(c.code);
  assert.equal(JSON.stringify(again.state), JSON.stringify(c.table.state));
  assert.equal(again.state.place, "tavern");
});

test("nodeMapOf lends the pack's map of a place only where the place is not in play, parked, gone or made at the table", () => {
  const c = played();
  const stored = c.table.world.data, s = c.table.state;
  assert.equal(nodeMapOf(s, "tavern", stored), undefined, "in play");
  assert.equal(nodeMapOf(s, "keep", stored), undefined, "parked");
  assert.equal(nodeMapOf(s, "nowhere", stored), undefined, "not a place of the world");
  assert.equal(nodeMapOf(s, 7, stored), undefined);
  assert.equal(nodeMapOf(s, "tavern", null), undefined, "no pack");
  const fresh = structuredClone(s); delete fresh.parked.keep;
  const m = nodeMapOf(fresh, "keep", stored);
  assert.deepEqual(m, stored.maps["keep-map"]);
  m.name = "changed";
  assert.notEqual(stored.maps["keep-map"].name, "changed", "a copy: the pack's own is never kept by the engine");
});
