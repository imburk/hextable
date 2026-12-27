// #2213, #2220 (docs/specs/model-packs.md, stage M4): a pack's list may give a thing on the map its own model, by its kind, its name or its state. What a player is sent of
// that (the `objects` of their models frame) comes from their own view and nothing else, so a thing they were not sent, or whose name they were not sent, changes
// nothing they are sent. The twin harness (twin.js): one table in two worlds that differ only in the hidden thing, through the real table server. The control reads
// every member as the DM and must be told apart.
import assert from "node:assert/strict";
import { test } from "node:test";
import { CONTENT } from "../../rules/src/content/index.js";
import { modelHooks } from "../src/modelpack-http.js";
import { savedRecord } from "../src/modelfiles.js";
import { KNIGHT, BARBARIAN, MAGE, ROGUE, makePack } from "./modelpack-fixtures.js";
import { twinRun } from "./twin.js";

const PACK = makePack({ models: { plain: { bytes: KNIGHT }, secret: { bytes: BARBARIAN }, vault: { bytes: MAGE }, treasury: { bytes: ROGUE } } });
const hidden = Object.keys(CONTENT.objects["secret-door"].states).find((s) => CONTENT.objects["secret-door"].states[s].hidden);
PACK.manifest.byObject = { "door-wooden": "plain", "secret-door": { [hidden]: "secret", closed: "secret", open: "secret" }, "pit-trap": "secret", crate: "plain" };
PACK.manifest.byObjectName = { "Panel by the stair": "secret", "Vault door": "vault", "Treasury door": { closed: "treasury" } };
const SHA = PACK.shaOf;

// A strip of grass; the hexes from q = 8 are a room nobody has been shown.
const field = (w) => {
  const s = w.state;
  for (const id of Object.keys(s.entities)) if (s.entities[id].side !== "party") delete s.entities[id];
  for (const k of Object.keys(s.map.levels[0].tiles)) s.map.levels[0].tiles[k] = { t: "grass" };
  s.map.walls = []; s.map.objects = [];
  const far = Object.keys(s.map.levels[0].tiles).filter((k) => Number(k.split(",")[0]) >= 8);
  s.map.regions = [{ id: "far", name: "Far room", level: s.map.levels[0].id, hexes: far, revealed: false }];
  w.must({ type: "setting", key: "autoEngage", value: false });
  ["wizard", "fighter", "rogue", "cleric"].forEach((id, i) => { w.must({ type: "place", actor: id, to: [{ q: 3, r: 0 }, { q: 3, r: 1 }, { q: 3, r: 2 }, { q: 2, r: 0 }][i] }); s.entities[id].owner = w.ids.Pat; s.entities[id].ownerName = "Pat"; });
};
const door = (w, id, def, q, state, more = {}) => ({ id, def, level: w.state.map.levels[0].id, at: { q, r: 0 }, edge: 0, state, ...more });
const thing = (w, id, def, q, state, more = {}) => ({ id, def, level: w.state.map.levels[0].id, at: { q, r: 0 }, state, ...more });
// Each case: what the world holds, plain and hidden, and the model only the hidden thing would have.
const CASES = {
  "a secret door, by kind, name and state": {
    model: "secret",
    hidden: (w) => w.state.map.objects.push(door(w, "s1", "secret-door", 5, hidden, { name: "Panel by the stair" })),
    plain: (w) => { const [a, b] = w.segment(5); w.state.map.walls.push({ id: "w1", level: w.state.map.levels[0].id, a, b, kind: "wall" }); },
  },
  "a door on ground not yet shown, by name": {
    model: "vault",
    hidden: (w) => w.state.map.objects.push(door(w, "v1", "door-wooden", 9, "closed", { name: "Vault door" })),
    plain: () => {},
  },
  "a door the party sees whose name it has not been told": {
    model: "treasury",
    hidden: (w) => w.state.map.objects.push(door(w, "t1", "door-wooden", 7, "closed", { name: "Treasury door" })),
    plain: (w) => w.state.map.objects.push(door(w, "t1", "door-wooden", 7, "closed")),
  },
  // #2220: things that stand in a hex.
  "a trap not yet found, by kind": {
    model: "secret",
    hidden: (w) => w.state.map.objects.push(thing(w, "p1", "pit-trap", 5, "hidden")),
    plain: () => {},
  },
  "a statue on ground not yet shown, by name": {
    model: "vault",
    hidden: (w) => w.state.map.objects.push(thing(w, "i1", "statue", 9, "standing", { name: "Vault door" })),
    plain: () => {},
  },
};

const { gridOf } = await import("../../rules/src/grid.js");
function run({ model, hidden: hide, plain }, { filter = true } = {}) {
  const byCode = new Map();
  const hooks = () => ({ modelHooks: { saved: () => savedRecord(PACK.manifest),
    sheet: (t, m, state) => modelHooks(() => byCode.get(t.code), { manifest: () => PACK.manifest }).sheet(t, filter ? m : { ...m, role: "dm" }, filter ? state : undefined) } });
  const withSegment = (fn) => (w) => fn(Object.assign(w, { segment: (q) => gridOf(w.state.map).edgeSegment({ q, r: 0 }, 0) }));
  const res = twinRun({ players: ["Pat", "Sam"], tables: hooks, setup(w) { byCode.set(w.code, w.tables); field(w); w.putIn(); }, steps: [{ by: "Pat", send: { t: "sync" } }] },
    { hide: withSegment(hide), plain: withSegment(plain) });
  const frame = (world, who) => world.raw[who].findLast((m) => m.t === "models");
  return { res, frame, model: SHA[model] };
}

for (const [name, c] of Object.entries(CASES)) {
  test(`${name}: every player is sent the same bytes in both worlds`, () => {
    const { res, frame, model } = run(c);
    assert.deepEqual(res.diffs, []);
    assert.ok(frame(res.hidden, "dm").models.some((m) => m.ref === model), "the hidden case happened: the DM's sheet has the thing's own model");
    for (const who of ["Pat", "Sam"]) for (const world of [res.plain, res.hidden]) assert.ok(!(frame(world, who)?.models ?? []).some((m) => m.ref === model), `${who} is never told of it`);
  });
  test(`${name}: control, with every member read as the DM the two worlds are told apart`, () => {
    const { res } = run(c, { filter: false });
    assert.notDeepEqual(res.diffs, []);
  });
}

test("a door the party sees is in a player's sheet, and gets its name's model once both sides are shown", () => {
  const { res, frame } = run(CASES["a door the party sees whose name it has not been told"]);
  const w = res.hidden.w, told = () => { const f = frame(res.hidden, "Pat"); return f.models[f.objects.t1].ref; };
  assert.equal(told(), SHA.plain, "until then, its kind's");
  w.must({ type: "revealRegion", region: "far", revealed: true });
  assert.equal(told(), SHA.treasury);
  w.must({ type: "setObject", object: "t1", state: "open" });
  assert.equal(frame(res.hidden, "Pat").objects.t1, undefined, "a state its line does not list: no model");
});
