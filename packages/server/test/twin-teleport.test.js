// Teleport and Word of Recall across the world (docs/specs/travel.md, Decision 9; #2207), in twin worlds through the table server: a place the players were not told of, how well the caster knows the one it names, and which row of
// the outcome table a roll fell on are in nothing a player is sent.
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { riverPack } from "../../rules/test/fixtures/world-pack.js";
import { playerNode } from "../../rules/src/known.js";
import { roll } from "../../rules/src/rng.js";
import { createAssets } from "../src/assets.js";
import { worldAssets } from "../src/tables.js";
import { twin } from "./twin.js";

const dirs = [];
after(() => { for (const d of dirs) rmSync(d, { recursive: true, force: true }); });
// A dice seed whose next 1d100 is `n`.
function seedFor(n) { for (let seed = 1; seed < 5000; seed++) if (roll({ rng: seed }, "1d100").total === n) return seed; assert.fail(`no seed rolls ${n}`); }
const PARTY = ["fighter", "rogue", "cleric", "wizard"];
const base = (inPack = false) => ({
  tables: () => { const dir = mkdtempSync(join(tmpdir(), "hextable-twin-teleport-")); dirs.push(dir); return worldAssets(() => createAssets({ dir })); },
  mask: (w) => Object.values(w.t.world?.assets ?? {}).map((a) => a.id),
  setup(w) {
    const p = w.pack = riverPack();
    if (inPack) w.putIn();
    w.dm.say({ t: "world", pack: p });
    assert.equal(w.last("dm", "error")?.error, undefined);
    for (const id of PARTY) w.state.entities[id].owner = ["cleric", "wizard"].includes(id) ? w.ids.Pat : w.ids.Sam;
    Object.assign(w.state.entities.wizard, { spells: ["teleport"], slots: { 7: 3 }, slotsMax: { 7: 3 } });
    Object.assign(w.state.entities.cleric, { spells: ["word-of-recall"], slots: { 6: 3 }, slotsMax: { 6: 3 } });
    w.must({ type: "setting", key: "autoEngage", value: false });
    w.must({ type: "loadMap", node: "keep", entry: "gate" });
    w.must({ type: "atlasEdit", op: "known", do: "level", who: "wizard", node: "tavern", level: "once" });
    if (!inPack) w.putIn();
  },
});
const seed = (n) => (w) => { w.state.rng = seedFor(n); };
const tele = (node, more = {}) => ({ by: "Pat", act: (w) => ({ type: "cast", actor: "wizard", spell: "teleport", slot: 7, node: node(w), ...more }), allowError: true });
const tavern = (w) => playerNode(w.state, "tavern");
const dmTold = (r) => r.raw.dm.flatMap((m) => (m.events ?? []).filter((e) => e.type === "manual" && e.partial).map((e) => e.text)).join(" | ");
const heard = (r, who, type) => r.raw[who].flatMap((m) => (m.events ?? []).filter((e) => e.type === type));

test("a place of the world the players were not told of: its id is no place, and the DM's list of what lies about an Off Target spot is the DM's (twin)", () => {
  const steps = [
    tele(() => "tomb"), tele(() => "pl9"),
    seed(60), tele(tavern),                                   // 60, viewed once: Off Target
    seed(95), tele(tavern, { targets: ["cleric"] }),
    { by: "Sam", send: { t: "history", types: ["cast", "note", "arrived"] } },
  ];
  const { hidden, plain } = twin({ ...base(true), steps }, (w) => {
    w.pack.nodes.push({ id: "tomb", kind: "scene", parent: "port", name: "The tomb of the river king" });
    for (let i = 0; i < 12; i++) w.pack.nodes.find((n) => n.id === "port").pins.push({ id: `p-tomb-${i}`, at: [150 + i * 190, 60 + (i % 4) * 560], name: "The tomb of the river king", to: "tomb" });
  });
  assert.match(dmTold(hidden), /Off Target.*The tomb of the river king/); assert.doesNotMatch(dmTold(plain), /tomb/);
  assert.ok(heard(hidden, "Pat", "note").some((e) => /goes astray/.test(e.text)));
  assert.equal(hidden.w.state.place, "tavern"); assert.ok(heard(hidden, "Sam", "arrived").length);
});

test("how well the caster knows the place, and which row the roll fell on, are not told: Off Target and Similar Area of the same roll are sent the same (twin)", () => {
  const { hidden, plain } = twin({ ...base(), steps: [seed(48), tele(tavern), seed(99), tele(tavern)] }, (w) => w.must({ type: "atlasEdit", op: "known", do: "level", who: "wizard", node: "tavern", level: "casual" }));
  assert.match(dmTold(hidden), /seen casually\): Off Target/); assert.match(dmTold(plain), /viewed once or described\): Similar Area/);
  assert.equal(hidden.w.state.place, "tavern");
});

test("a place marked a false destination, a sanctuary the DM set and what a creature took from a place are sent to nobody (twin)", () => {
  const { hidden } = twin({ ...base(), steps: [seed(70), tele(tavern), { by: "Pat", send: { type: "sync" } }] }, (w) => {
    w.must({ type: "atlasEdit", op: "known", do: "false", node: "tavern", false: true });
    w.must({ type: "atlasEdit", op: "known", do: "sanctuary", who: "cleric", node: "keep", entry: "gate" });
    w.must({ type: "atlasEdit", op: "known", do: "link", who: "rogue", node: "keep", item: "A tile from the hearth" });
  });
  assert.match(dmTold(hidden), /false destination\): Similar Area/);
});
