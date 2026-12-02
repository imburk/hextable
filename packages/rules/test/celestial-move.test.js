// Conjure Celestial's Cylinder moves with its caster (#1195; DEBT W69 (2)): `zone.move` with `with: "move"` on a cylinder, laid out by `moveZone` and bathing whom it moves onto.
// Every action goes through apply(). docs/specs/rules-expansion.md, "Build notes: Conjure Celestial's Cylinder moves (#1195)".
import assert from "node:assert/strict";
import { test } from "node:test";
import { SPELLS } from "../src/content/index.js";
import { lintEntry } from "../src/content/schema.js";
import { effectsOf } from "../src/durations.js";
import { apply, current } from "../src/engine.js";
import { lightAt } from "../src/sight.js";
import { readEntry } from "../src/content/reader.js";
import { newGame } from "../src/scenario.js";

const DM = { role: "dm", userId: "dm" };
const ok = (r) => { assert.ok(r.ok, r.error); return r; };
const turnOf = (s, id) => { for (let i = 0; i < 40 && current(s) !== id; i++) ok(apply(s, { type: "endTurn", actor: current(s) }, DM)); assert.equal(current(s), id); };

function field() {
  const s = newGame(5);
  for (const id of Object.keys(s.entities)) if (s.entities[id].side !== "party") delete s.entities[id];
  for (const k of Object.keys(s.map.levels[0].tiles)) s.map.levels[0].tiles[k] = { t: "grass" };
  s.settings.autoEngage = false;
  for (const [id, [q, r]] of Object.entries({ wizard: [-5, 0], fighter: [-4, 2], rogue: [-4, -2], cleric: [-3, 1] })) ok(apply(s, { type: "place", actor: id, to: { q, r } }, DM));
  for (const e of Object.values(s.entities)) e.hp = e.maxHp = 400;
  Object.assign(s.entities.cleric, { slots: { 7: 2 }, slotsMax: { 7: 2 } });
  s.entities.cleric.abil.wis = 30; s.entities.cleric.spells.push("conjure-celestial");
  return s;
}
const foe = (s, q, r, hidden = false) => {
  const g = ok(apply(s, { type: "spawn", monster: "goblin-warrior", at: { q, r }, ...(hidden ? { hidden: true } : {}) }, DM)).events.find((e) => e.type === "spawned").id;
  Object.assign(s.entities[g], { hp: 900, maxHp: 900 }); s.entities[g].abil.dex = 1;
  return g;
};
const fxOf = (s) => effectsOf(s).find((x) => x.spell === "conjure-celestial");
const setup = (extra) => {
  const s = field(); foe(s, -4, 0); const ids = extra(s);
  ok(apply(s, { type: "startEncounter", center: { q: -4, r: 0 }, radius: 3 }, DM));
  turnOf(s, "cleric");
  ok(apply(s, { type: "cast", actor: "cleric", spell: "conjure-celestial", slot: 7, hex: { q: 3, r: 0 } }, DM));
  return { s, ids };
};
const mv = (s, to) => apply(s, { type: "moveZone", actor: "cleric", to }, DM);
// the caster walks a step first: "when you move on your turn"
const walk = (s) => ok(apply(s, { type: "move", actor: "cleric", to: { q: -2, r: 1 } }, DM));

test("the entry lints with zone.move on a cylinder, and a cylinder may not roll without `with`", () => {
  const d = SPELLS["conjure-celestial"].def;
  assert.deepEqual([d.zone.move, d.zone.with], [30, "move"]);
  assert.deepEqual(lintEntry("spells", d, { strict: false }), []);
  const bad = structuredClone(d); delete bad.zone.with;
  assert.match(lintEntry("spells", bad, { strict: false }).join("|"), /zone\.move/);
});

test("the caster walks and moves the Cylinder up to 30 feet; more is refused, and only once a turn", () => {
  const { s } = setup(() => {});
  assert.match(mv(s, { q: 6, r: 0 }).error, /not moved this turn/, "not before the caster moves");
  walk(s);
  const fx = fxOf(s), from = fx.zone.hexes.slice();
  assert.match(mv(s, { q: 10, r: 0 }).error, /30 ft/);
  assert.deepEqual(fx.zone.hexes, from, "a refusal changes nothing");
  const r = ok(mv(s, { q: 9, r: 0 }));
  assert.ok(r.events.some((e) => e.type === "zoneMoved"));
  assert.ok(fx.zone.hexes.includes("9,0") && !fx.zone.hexes.includes("3,0"));
  assert.match(mv(s, { q: 8, r: 0 }).error, /has moved this turn/);
});

test("a foe it moves onto is seared, an ally healed; one the caster cannot see is not", () => {
  const { s, ids } = setup((s) => { const f = s.entities.fighter; f.hp = 100; return { g: foe(s, 9, 0), hid: foe(s, 9, 1, true) }; });
  ok(apply(s, { type: "place", actor: "fighter", to: { q: 8, r: 0 } }, DM));
  s.entities.fighter.hp = 100;
  const hp = { g: s.entities[ids.g].hp, hid: s.entities[ids.hid].hp };
  walk(s);
  const r = ok(mv(s, { q: 9, r: 0 }));
  assert.ok(s.entities[ids.g].hp < hp.g, "the foe is seared");
  assert.ok(s.entities.fighter.hp > 100, "the ally is healed");
  assert.equal(s.entities[ids.hid].hp, hp.hid, "a creature the caster cannot see is not bathed");
  assert.ok(!JSON.stringify(r.events).includes(ids.hid), "nothing names it");
  assert.equal(s.entities[ids.hid].hidden, true);
  assert.notEqual(fxOf(s).zone.last[ids.g], undefined, "its go this turn is marked (once a turn)");
});

test("the Cylinder's cells are where it is now, and Concentration's end removes it", () => {
  const { s } = setup(() => {});
  walk(s);
  ok(mv(s, { q: 9, r: 0 }));
  const fx = fxOf(s);
  assert.equal(fx.zone.origin.q, 9);
  assert.ok(fx.zone.hexes.includes("9,0") && !fx.zone.hexes.includes("3,0"), "not where it was");
  ok(apply(s, { type: "endEffect", effect: fx.id }, DM));
  assert.equal(fxOf(s), undefined);
});

test("Bright Light fills the Cylinder where it is now, none beyond it, gone at the end", () => {
  const d = SPELLS["conjure-celestial"].def;
  assert.deepEqual(d.terrain, { bright: true });
  assert.match(readEntry("spells", d, { pack: "t" }).lines.join(" "), /Bright Light.*no Dim Light/);
  const bad = structuredClone(d); bad.terrain = { bright: true, light: 10 };
  assert.match(lintEntry("spells", bad, { strict: false }).join("|"), /terrain\.bright/);
  const s = field(); foe(s, -4, 0); s.map.levels[0].light = "dark";
  ok(apply(s, { type: "startEncounter", center: { q: -4, r: 0 }, radius: 3 }, DM));
  turnOf(s, "cleric");
  const L = (q, r) => lightAt(s, { q, r, z: 0 });
  assert.equal(L(3, 0), "dark", "dark before the cast");
  ok(apply(s, { type: "cast", actor: "cleric", spell: "conjure-celestial", slot: 7, hex: { q: 3, r: 0 } }, DM));
  assert.equal(L(3, 0), "bright"); assert.equal(L(4, 0), "bright");
  assert.equal(L(6, 0), "dark", "no Dim Light beyond it");
  walk(s); ok(mv(s, { q: 9, r: 0 }));
  assert.equal(L(9, 0), "bright"); assert.equal(L(3, 0), "dark", "not where it was");
  ok(apply(s, { type: "endEffect", effect: fxOf(s).id }, DM));
  assert.equal(L(9, 0), "dark", "gone at the end");
});

test("a failed Concentration save ends the Cylinder and its light", () => {
  const s = field(); foe(s, -4, 0); s.map.levels[0].light = "dark";
  ok(apply(s, { type: "startEncounter", center: { q: -4, r: 0 }, radius: 3 }, DM));
  turnOf(s, "cleric");
  ok(apply(s, { type: "cast", actor: "cleric", spell: "conjure-celestial", slot: 7, hex: { q: 3, r: 0 } }, DM));
  assert.equal(lightAt(s, { q: 3, r: 0, z: 0 }), "bright");
  const c = s.entities.cleric; for (const a of Object.keys(c.abil)) c.abil[a] = 1; c.saveProf = [];
  const r = ok(apply(s, { type: "setHp", actor: "cleric", hp: 100 }, DM));
  assert.equal(r.events.find((e) => e.type === "concentration").success, false);
  assert.equal(fxOf(s), undefined, "the effect is gone");
  assert.equal(lightAt(s, { q: 3, r: 0, z: 0 }), "dark", "and so is its light");
});
