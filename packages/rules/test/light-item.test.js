// Light read from a Spell Scroll (#1550, T303 (3)): `use` refuses `object` with an item (features.js, 'Use an object or an item, not both'), so the client offers no object for an item's Light; a Light scroll read with none lights the reader.
import assert from "node:assert/strict";
import { test } from "node:test";
import { apply } from "../src/engine.js";
import { newGame } from "../src/scenario.js";
import { newMap } from "../src/map.js";

const DM = { role: "dm", userId: "dm" };
const ok = (r) => { assert.ok(r.ok, r.error); return r; };
function yard() {
  const tiles = {};
  for (let q = -6; q <= 14; q++) for (let r = -6; r <= 6; r++) tiles[`${q},${r}`] = { t: "grass" };
  const s = newGame(7);
  for (const id of Object.keys(s.entities)) if (id !== "wizard") delete s.entities[id];
  ok(apply(s, { type: "loadMap", map: newMap({ id: "field", name: "Field", starts: [{ q: 0, r: 0 }], levels: [{ id: "g", name: "G", z: 0, tiles }] }) }, DM));
  s.settings.autoEngage = false;
  Object.assign(s.entities.wizard, { pos: { q: 0, r: 0, z: 0 }, hp: 500, maxHp: 500 });
  s.entities.wizard.sheet.items = [{ id: "sc", item: "spell-scroll", spell: "light" }];
  s.map.objects.push({ id: "c", def: "crate", level: "g", at: { q: 1, r: 0 }, state: "standing" });
  return s;
}
const lights = (s) => (s.effects ?? []).filter((fx) => fx.spell === "light");

test("the engine refuses an object with an item (`use` takes `object` for a map object's own use): a Light scroll lights its reader only", () => {
  const s = yard();
  const r = apply(s, { type: "use", actor: "wizard", item: "sc", object: "c" }, DM);
  assert.equal(r.ok, false);
  assert.match(r.error, /Use an object or an item, not both/);
  assert.equal(lights(s).length, 0, "a refusal changes nothing");
  ok(apply(s, { type: "use", actor: "wizard", item: "sc" }, DM));
  assert.ok(s.entities.wizard.light, "no object: the reader carries the light");
  assert.equal(lights(s)[0]?.terrain?.object, undefined);
});
