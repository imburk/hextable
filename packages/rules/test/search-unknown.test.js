// The Search action of a creature the party does not know of (#1542, DEBT T301), ruled as its Study is (#1540, engine/features.js `searchingUnknown`): it rolls nothing, finds nothing, unhides nothing, spends its action
// in a fight, and the DM alone is told what lay within its reach. A searcher the party knows of is unchanged. What players are sent is packages/server/test/twin-search.test.js.
import assert from "node:assert/strict";
import { test } from "node:test";
import { CONTENT } from "../src/content/index.js";
import { apply } from "../src/engine.js";
import * as H from "../src/hex.js";
import { newMap } from "../src/map.js";
import { newGame } from "../src/scenario.js";
import { unknown } from "../src/vision.js";
import { viewEvents } from "../src/view.js";

const DM = { role: "dm", userId: "dm" };
const PAT = { role: "player", userId: "pat" };
const ok = (r) => { assert.ok(r.ok, r.error); return r; };
const obj = (s, id) => s.map.objects.find((o) => o.id === id);
const thing = (id, def, q, r, more = {}) => ({ id, def, level: "ground", at: { q, r }, state: CONTENT.objects[def].initial, ...more });
const of = (res, type) => res.events.filter((e) => e.type === type);
const EASY = { dc: { find: 1 } };
const DARTS = (more = {}) => thing("darts", "poisoned-darts", -1, 0, { ...EASY, ...more });

function floor(objects = []) {
  const tiles = Object.fromEntries(H.range({ q: 0, r: 0 }, 6).map((h) => [H.col(h), { type: "stone", t: "stone" }]));
  const s = newGame(8);
  ok(apply(s, { type: "loadMap", map: newMap({ id: "floor", name: "A floor", starts: [{ q: -4, r: 0 }], levels: [{ id: "ground", name: "Ground", z: 0, tiles }], objects }) }, DM));
  apply(s, { type: "setting", key: "autoEngage", value: false }, DM);
  apply(s, { type: "claim", entity: "fighter", user: "pat", userName: "Pat" }, PAT);
  ok(apply(s, { type: "place", actor: "fighter", to: { q: -2, r: 0 } }, DM));
  [["wizard", 5, -5], ["cleric", 5, -4], ["rogue", 5, -3]].forEach(([id, q, r]) => ok(apply(s, { type: "place", actor: id, to: { q, r } }, DM)));
  for (const e of Object.values(s.entities)) if (e.side === "party") e.hp = e.maxHp = 400;
  return s;
}
const lurker = (s, hidden = true, name = "Lurker") => {
  ok(apply(s, { type: "spawn", monster: "goblin-warrior", at: { q: 3, r: 3 }, name, hidden }, DM));
  const id = Object.keys(s.entities).find((k) => s.entities[k].name === name);
  s.entities[id].pos = { q: -1, r: 1, z: 0 };
  return id;
};
const search = (s, actor, by = DM) => apply(s, { type: "search", actor }, by);

test("a creature the party does not know of that searches rolls nothing, finds nothing and unhides nothing; the DM alone is told what lay within reach", () => {
  const s = floor([DARTS()]);
  const id = lurker(s);
  assert.ok(unknown(s, s.entities[id]));
  s.entities.rogue.pos = { q: 0, r: 1, z: 0 };
  s.entities.rogue.hiding = { dc: 1 };                      // hiding from the goblin, which would see it but for its hiding
  const rng = structuredClone(s.rng);
  const r = ok(search(s, id));
  assert.equal(of(r, "check").length, 0, "no check is rolled");
  assert.deepEqual(s.rng, rng, "no die is drawn");
  assert.equal(obj(s, "darts").state, "hidden", "the plate is not found");
  assert.ok(s.entities.rogue.hiding, "the hiding creature is not found");
  assert.equal(of(r, "object").length + of(r, "found").length, 0);
  const m = of(r, "manual");
  assert.equal(m.length, 1, "one note");
  assert.ok(m[0].partial && /rolls nothing/.test(m[0].text) && /Poisoned Darts \(DC 1\)/.test(m[0].text) && /Stealth 1/.test(m[0].text), m[0].text);
  assert.deepEqual(viewEvents(r.events, s, PAT), [], "players are sent nothing");
});

test("with nothing within its reach the note says so, and the search is still not rolled", () => {
  const s = floor([]);
  const id = lurker(s);
  const rng = structuredClone(s.rng);
  const r = ok(search(s, id));
  assert.deepEqual(s.rng, rng);
  assert.equal(of(r, "check").length, 0);
  assert.match(of(r, "manual")[0].text, /Nothing within its reach is found by a Search/);
});

test("a creature the party knows of searches as anyone does", () => {
  const s = floor([DARTS()]);
  const id = lurker(s, false, "Seen");
  assert.ok(!unknown(s, s.entities[id]));
  const rng = structuredClone(s.rng);
  const r = ok(search(s, id));
  assert.equal(of(r, "check")[0].skill, "perception");
  assert.notDeepEqual(s.rng, rng, "the die is drawn");
  assert.equal(obj(s, "darts").state, "found");
  const pat = ok(search(floor([DARTS()]), "fighter", PAT));
  assert.equal(of(pat, "check")[0].found, 1);
});

test("in a fight the unknown creature's Search spends its action, on its own turn", () => {
  const s = floor([DARTS()]);
  const id = lurker(s);
  ok(apply(s, { type: "startEncounter", center: { q: 0, r: 0 }, radius: 12 }, DM));
  ok(apply(s, { type: "place", actor: "fighter", to: { q: 5, r: -2 } }, DM));
  ok(apply(s, { type: "setting", key: "sight", value: "los" }, DM));       // a fight shows the party every creature in it under the default sight; under "los" only what a party member has a line to
  s.map.walls.push({ id: "w", level: "ground", a: [1, -100], b: [1, 100], kind: "wall" });
  assert.ok(unknown(s, s.entities[id]), "not known of");
  s.encounter.turn = s.encounter.order.findIndex((x) => x.id === id);
  const before = s.encounter.budget.action;
  const r = ok(search(s, id));
  assert.equal(s.encounter.budget.action, before - 1, "the action is spent");
  assert.equal(of(r, "check").length, 0);
  assert.equal(obj(s, "darts").state, "hidden");
  assert.equal(search(s, id).ok, false, "and not twice");
});
