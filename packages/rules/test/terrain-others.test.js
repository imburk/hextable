// #1048, part 4: `terrain.difficult: "others"`, the following Emanation of `"foes"` made Difficult Terrain for every creature but its caster (Investiture of Ice: "Difficult Terrain except for you").
// The spell here is invented for the test (a copy of Conjure Minor Elementals' shape); the party's own is in the private pack.
import assert from "node:assert/strict";
import { test } from "node:test";
import { CONTENT, SPELLS } from "../src/content/index.js";
import { lintEntry } from "../src/content/schema.js";
import { readEntry } from "../src/content/reader.js";
import { spellProfile } from "../src/effects.js";
import { apply, moveOptions } from "../src/engine.js";
import { newGame } from "../src/scenario.js";

const DM = { role: "dm", userId: "dm" };
const ok = (r) => { assert.ok(r.ok, r.error); return r; };
const ICE = { ...structuredClone(CONTENT.spells["conjure-minor-elementals"]), id: "hb-ice", name: "Ice Ground", source: "homebrew:test", checked: false, terrain: { difficult: "others", size: 15 }, effects: [{ modifier: { on: "ac", op: "add", value: 1 } }] };
delete ICE.higher;
const lint = (def) => lintEntry("spells", def, { strict: false });

function field(withSpell = true) {
  const s = newGame(5);
  for (const id of Object.keys(s.entities)) if (s.entities[id].side !== "party") delete s.entities[id];
  for (const k of Object.keys(s.map.levels[0].tiles)) s.map.levels[0].tiles[k] = { t: "grass" };
  s.settings.autoEngage = false;
  SPELLS[ICE.id] = spellProfile(ICE);
  for (const [id, q, r] of [["wizard", 0, 6], ["fighter", 0, 0], ["rogue", -4, 4], ["cleric", 6, 1]]) ok(apply(s, { type: "place", actor: id, to: { q, r } }, DM));
  const f = s.entities.fighter;
  f.spells.push(ICE.id); f.slots = { 1: 4, 2: 3, 3: 3, 4: 3, 5: 3 }; f.slotsMax = { ...f.slots };
  for (const e of Object.values(s.entities)) e.hp = e.maxHp = 300;
  if (withSpell) ok(apply(s, { type: "cast", actor: "fighter", spell: ICE.id, target: "fighter" }, DM));
  return s;
}
const cost = (s, e, q, r) => { const v = [...moveOptions(s, e).values()].find((o) => o.h.q === q && o.h.r === r); return v?.cost ?? v?.spent; };
const foeAt = (s, q, r) => { const e = s.entities[ok(apply(s, { type: "spawn", monster: "goblin-warrior", at: { q, r } }, DM)).events[0].id]; e.hp = e.maxHp = 300; return e; };

test("lint and reader: `difficult: \"others\"` takes a size and nothing else, aimed at its caster; \"foes\" is as before", () => {
  assert.deepEqual(lint(ICE), []);
  assert.ok(lint({ ...ICE, terrain: { difficult: "others" } }).length, "a size");
  assert.ok(lint({ ...ICE, terrain: { difficult: "others", size: 15, obscured: "light" } }).length);
  assert.ok(lint({ ...ICE, terrain: { difficult: "everyone", size: 15 } }).length);
  assert.ok(lint({ ...ICE, target: { creature: { count: 1 } } }).length, "aimed at its caster");
  const r = readEntry("spell", ICE);
  assert.match(r.lines.join("\n"), /Difficult Terrain for every creature except the caster, allies of the caster included/);
  assert.deepEqual(r.problems, []);
});

test("the ground is difficult for a foe and for an ally, and not for the caster, and goes with the caster", () => {
  const s = field(), plain = field(false);
  const foe = foeAt(s, 6, 0), pfoe = foeAt(plain, 6, 0);
  const ally = s.entities.cleric, pally = plain.entities.cleric;
  const fx = s.effects.find((x) => x.spell === ICE.id);
  assert.deepEqual([fx.terrain.difficult, fx.terrain.follows], ["others", "fighter"]);
  assert.ok(cost(s, foe, 2, 0) > cost(plain, pfoe, 2, 0), "a foe pays more inside");
  assert.ok(cost(s, ally, 2, 1) > cost(plain, pally, 2, 1), "so does an ally, unlike ground that is difficult for foes only");
  // The caster walking in its own ground pays the plain cost.
  const caster = s.entities.fighter, pcaster = plain.entities.fighter;
  assert.equal(cost(s, caster, 2, 0), cost(plain, pcaster, 2, 0), "the caster pays nothing extra");
  // The Emanation moves with the caster: after it walks, the ground near the foe is dearer than it was.
  const before = cost(s, foe, 5, 0);
  ok(apply(s, { type: "move", actor: "fighter", to: { q: 4, r: 0 } }, DM));
  assert.ok(cost(s, foe, 5, 0) > before || before === undefined, "the ground by the caster's new place is difficult");
});
