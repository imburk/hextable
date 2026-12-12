// #1680: Fire Shield sheds its light in the engine, with the existing `light` step, instead of leaving it to the DM. Sunbeam and Starry Wisp, which a `light` step could not aim (DEBT T389), are in aimed-lights.test.js (#1688).
// SRD 5.2.1: Fire Shield ("shedding Bright Light in a 10-foot radius and Dim Light for an additional 10 feet", 10 minutes).
import assert from "node:assert/strict";
import { test } from "node:test";
import { SPELLS } from "../src/content/index.js";
import { lintEntry } from "../src/content/schema.js";
import { derive } from "../src/derive.js";
import { apply, makeEntity } from "../src/engine.js";
import { newGame } from "../src/scenario.js";
import { lightAt } from "../src/sight.js";

const DM = { role: "dm", userId: "dm" };
const ok = (r) => { assert.ok(r.ok, r.error); return r; };
const A = { str: 10, dex: 14, con: 14, int: 16, wis: 16, cha: 16 };
const SHEETS = {
  wizard: { name: "Vex", class: "wizard", level: 11, abilities: A, skills: ["arcana", "history"], spells: ["fire-shield"] },
};

// Open grass, a dark night, the caster at the origin and a goblin a few hexes off.
function table(who, goblinAt = 3, seed = 5) {
  const s = newGame(seed);
  for (const id of Object.keys(s.entities)) delete s.entities[id];
  for (const k of Object.keys(s.map.levels[0].tiles)) s.map.levels[0].tiles[k] = { t: "grass" };
  s.map.levels[0].light = "dark";
  s.settings.autoEngage = false;
  const sheet = SHEETS[who];
  s.entities[who] = makeEntity(derive(sheet).record, { id: who, kind: "pc", side: "party", owner: "pat", ownerName: "Pat", pos: { q: 0, r: 0, z: 0 } });
  s.entities[who].sheet = structuredClone(sheet);
  const g = ok(apply(s, { type: "spawn", monster: "goblin-warrior", at: { q: goblinAt, r: 0 } }, DM)).events[0].id;
  return { s, g };
}
const at = (q) => ({ q, r: 0, z: 0 });
// What a viewer standing q hexes from the caster finds there, for each q given.
const lit = (s, qs) => qs.map((q) => lightAt(s, at(q)));

const lightOf = (s, id) => s.entities[id].light && [s.entities[id].light.bright, s.entities[id].light.dim];
const effectsOf = (s, spell) => (s.effects ?? []).filter((fx) => fx.spell === spell);
const noLightLeft = (def) => !JSON.stringify(def.effects).match(/"manual"[^}]*Light/i) && !/The DM (handles|applies) the light/i.test(def.text);

test("the entries lint, hold a light step, and no longer hand the light to the DM", () => {
  for (const [id, light] of [["fire-shield", { bright: 10, dim: 10 }]]) {
    const def = SPELLS[id].def, steps = JSON.stringify(def.effects);
    assert.deepEqual(lintEntry("spells", def, { strict: false }), [], id);
    assert.ok(steps.includes(JSON.stringify({ light })), `${id} has a light step of ${JSON.stringify(light)}`);
    assert.ok(noLightLeft(def), `${id}: the light is not the DM's`);
  }
});

test("Fire Shield: the caster sheds Bright Light 10 feet and Dim Light 10 feet more until the spell ends", () => {
  const { s } = table("wizard");
  assert.deepEqual(lit(s, [0, 2, 3, 4, 5, 6]), ["dark", "dark", "dark", "dark", "dark", "dark"]);
  const r = ok(apply(s, { type: "cast", actor: "wizard", spell: "fire-shield", slot: 4, choice: "fire" }, DM));
  assert.ok(r.events.some((e) => e.type === "light" && e.id === "wizard" && e.bright === 10 && e.dim === 10));
  assert.deepEqual(lightOf(s, "wizard"), [10, 10]);
  assert.deepEqual(lit(s, [0, 2, 3, 4, 5, 6]), ["bright", "bright", "dim", "dim", "dark", "dark"], "10 feet bright, 10 more dim");
  assert.ok(!r.events.some((e) => e.type === "manual" && /Light/.test(e.text) && !/(Resistance|resist)/.test(e.text) && e.text !== SPELLS["fire-shield"].def.text), "no light is handed to the DM");
  // It goes where the caster goes.
  s.entities.wizard.pos = at(-6);
  assert.deepEqual(lit(s, [-6, -4, -3, -2, -1]), ["bright", "bright", "dim", "dim", "dark"]);
  // The light stays for the 10 minutes and is gone with the spell.
  const [fx] = effectsOf(s, "fire-shield");
  assert.equal(fx.until.clock, s.clock + 10);
  ok(apply(s, { type: "advanceTime", minutes: 9 }, DM));
  assert.ok(s.entities.wizard.light);
  const t = ok(apply(s, { type: "advanceTime", minutes: 1 }, DM));
  assert.ok(t.events.some((e) => e.type === "light" && e.id === "wizard" && e.bright === 0 && e.dim === 0));
  assert.equal(s.entities.wizard.light, undefined);
  assert.equal(lightAt(s, at(-6)), "dark");
  assert.equal(effectsOf(s, "fire-shield").length, 0);
});
