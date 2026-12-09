// Light read from a Spell Scroll (#1550, T303 (3); #1560, T308): `use` refuses `object` with an item (features.js, 'Use an object or an item, not both'), because `object` is a map object's own use. The object a spell
// from an item is cast on is `cast: { object }`, forwarded to the cast as `cast { spell, object }` takes it, with the same checks. A Light scroll read with none lights the reader.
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
const wand = (s) => { s.entities.wizard.sheet.items.push({ id: "pot", item: "potion-of-healing" }); };
const lights = (s) => (s.effects ?? []).filter((fx) => fx.spell === "light");

test("the engine refuses `object` beside an item (`use` takes `object` for a map object's own use), and says where an item's object goes; a Light scroll with none lights its reader", () => {
  const s = yard();
  const r = apply(s, { type: "use", actor: "wizard", item: "sc", object: "c" }, DM);
  assert.equal(r.ok, false);
  assert.match(r.error, /Use an object or an item, not both/);
  assert.match(r.error, /cast: \{ object \}/);
  assert.equal(lights(s).length, 0, "a refusal changes nothing");
  ok(apply(s, { type: "use", actor: "wizard", item: "sc" }, DM));
  assert.ok(s.entities.wizard.light, "no object: the reader carries the light");
  assert.equal(lights(s)[0]?.terrain?.object, undefined);
});

test("`cast: { object }` lights the object as `cast { spell, object }` does: the scroll is read, the object sheds the light, the reader carries none", () => {
  const s = yard();
  const r = ok(apply(s, { type: "use", actor: "wizard", item: "sc", cast: { object: "c" } }, DM));
  assert.equal(lights(s).length, 1);
  assert.equal(lights(s)[0].terrain?.object, "c", "the light is on the crate");
  assert.ok(!s.entities.wizard.light, "not on the reader");
  assert.ok(!(s.entities.wizard.sheet.items ?? []).some((x) => x.id === "sc"), "the scroll is used up");
  assert.ok(r.events.some((e) => e.type === "item" && e.key === "sc"));
  // the same as a class's own cast of the spell
  const t = yard();
  t.entities.wizard.spells.push("light");
  ok(apply(t, { type: "cast", actor: "wizard", spell: "light", object: "c" }, DM));
  assert.deepEqual(lights(t)[0].terrain, lights(s)[0].terrain);
});

test("`cast: { object }` has the cast's checks: an object out of Touch and one that is not there are refused, and nothing is spent", () => {
  const s = yard();
  s.map.objects.push({ id: "far", def: "crate", level: "g", at: { q: 5, r: 0 }, state: "standing" });
  const before = JSON.stringify(s);
  for (const object of ["far", "nowhere"]) {
    const r = apply(s, { type: "use", actor: "wizard", item: "sc", cast: { object } }, DM);
    assert.equal(r.ok, false, object);
    assert.equal(JSON.stringify(s), before, `a refusal changes nothing (${object})`);
  }
  assert.match(apply(s, { type: "use", actor: "wizard", item: "sc", cast: { object: "far" } }, DM).error, /5 ft|away|reaches/);
});

test("`cast` is refused when it is not { object: id }, and for an item that casts no spell", () => {
  const s = yard();
  const before = JSON.stringify(s);
  for (const cast of ["c", ["c"], null, { object: 3 }, { object: "c", hex: { q: 1, r: 0 } }, { target: "wizard" }]) {
    const r = apply(s, { type: "use", actor: "wizard", item: "sc", cast }, DM);
    assert.equal(r.ok, false, JSON.stringify(cast));
    assert.match(r.error, /cast: \{ object \}|by its id/, JSON.stringify(cast));
  }
  assert.equal(JSON.stringify(s), before, "a refusal changes nothing");
  wand(s);
  const before2 = JSON.stringify(s);   // with the potion added
  const r = apply(s, { type: "use", actor: "wizard", item: "pot", cast: { object: "c" } }, DM);
  assert.equal(r.ok, false);
  assert.match(r.error, /casts no spell/);
  assert.equal(JSON.stringify(s), before2);
  assert.equal(lights(s).length, 0);
  assert.equal(s.entities.wizard.sheet.items.some((x) => x.id === "sc"), true, "the scroll is kept");
});

test("`cast: {}` names no object: the reader carries the light", () => {
  const s = yard();
  ok(apply(s, { type: "use", actor: "wizard", item: "sc", cast: {} }, DM));
  assert.ok(s.entities.wizard.light);
  assert.equal(lights(s)[0]?.terrain?.object, undefined);
});
