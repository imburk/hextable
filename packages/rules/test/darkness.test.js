// Darkness keeps its area (#1095): the spell lays a 15-foot-radius sphere of magical Darkness at a point (`terrain.dark`): Heavily Obscured, Darkvision does not see through it
// and light does not light it; Blindsight and Truesight in range do. SRD 5.2.1, Darkness ("magical Darkness spreads from a point within range and fills a 15-foot-radius
// Sphere. Darkvision can't see through it, and nonmagical light can't illuminate it"); Truesight ("You can see in normal and magical Darkness"); Daylight ("If any of this
// spell's area overlaps with an area of Darkness created by a spell of level 3 or lower, that other spell is dispelled"). Docs: docs/specs/rules-expansion.md, "Build notes: Darkness".
import assert from "node:assert/strict";
import { test } from "node:test";
import { CONTENT, SPELLS } from "../src/content/index.js";
import { lintEntry } from "../src/content/schema.js";
import { derive } from "../src/derive.js";
import { apply, current, makeEntity } from "../src/engine.js";
import { newGame } from "../src/scenario.js";
import { darkAt, obscuredAt } from "../src/terrain.js";
import { canSee, lightAt, sees } from "../src/sight.js";
import { seesPlace } from "../src/vision.js";

const DM = { role: "dm", userId: "dm" };
const ok = (r) => { assert.ok(r.ok, r.error); return r; };
const wizard = { name: "Wyn", class: "wizard", level: 17, subclass: "evoker", abilities: { str: 10, dex: 14, con: 12, int: 18, wis: 12, cha: 10 }, skills: ["arcana", "history"],
  spells: ["darkness", "daylight", "sunburst", "fog-cloud", "magic-missile"] };

function table(seed = 5) {
  const s = newGame(seed);
  for (const id of Object.keys(s.entities)) delete s.entities[id];
  for (const k of Object.keys(s.map.levels[0].tiles)) s.map.levels[0].tiles[k] = { t: "grass" };
  s.settings.autoEngage = false;
  for (const [id, q, r] of [["wyn", 0, 0], ["pia", -1, 1]]) {
    s.entities[id] = makeEntity(derive(wizard).record, { id, kind: "pc", side: "party", owner: "pat", ownerName: id, pos: { q, r, z: 0 } });
    s.entities[id].sheet = structuredClone(wizard);
  }
  const b = ok(apply(s, { type: "spawn", monster: "bandit", at: { q: -3, r: 8 } }, DM)).events[0].id;      // a foe far off, so that a fight started here lasts
  Object.assign(s.entities[b], { hp: 500, maxHp: 500 });
  return s;
}
const mob = (s, name, at, senses = {}) => { const id = ok(apply(s, { type: "spawn", monster: "goblin-warrior", at, name }, DM)).events[0].id; Object.assign(s.entities[id], { hp: 500, maxHp: 500, senses }); return s.entities[id]; };
const cast = (s, actor, spell, more) => {
  if (!s.encounter) ok(apply(s, { type: "startEncounter", center: { q: 0, r: 0 }, radius: 8 }, DM));
  for (let i = 0; i < 40 && (current(s) !== actor || s.encounter.budget.action === 0); i++) ok(apply(s, { type: "endTurn", actor: current(s) }, DM));
  return apply(s, { type: "cast", actor, spell, ...more }, DM);
};
const at = (q, r) => ({ q, r, z: 0 });

test("the entry: Darkness lints, is `assist`, and lays a dark sphere of 15 feet that the DM's text says the rest of", () => {
  const def = SPELLS.darkness.def;
  assert.deepEqual(lintEntry("spells", def, { strict: false }), []);
  assert.equal(def.tier, "assist");
  assert.deepEqual(def.terrain, { dark: true, onObject: true });
  assert.deepEqual(def.target, { area: { shape: "sphere", size: 15 } });
  assert.equal(def.concentration, true);
  const bad = (t, over = {}) => lintEntry("spells", { ...structuredClone(def), ...over, terrain: t }, { strict: false }).join("\n");
  assert.match(bad({ dark: false }), /terrain\.dark/);
  assert.match(bad({ dark: true, difficult: true }), /terrain\.dark/);
  assert.match(bad({ dark: true }, { duration: "instant", concentration: false }), /terrain\.dark/);
  assert.match(bad({ dark: true }, { target: { area: { shape: "cube", size: 15 } } }), /terrain\.dark/);
});

test("casting it lays a dark, Heavily Obscured sphere round the point, held while the caster concentrates, and gone when it ends", () => {
  const s = table();
  const r = ok(cast(s, "pia", "darkness", { hex: at(8, 0), slot: 2 }));
  const fx = s.effects.find((x) => x.spell === "darkness");
  assert.ok(fx && fx.conc === true && fx.terrain.dark === true && fx.terrain.obscured === "heavy");
  assert.ok(r.events.some((e) => e.type === "manual" && /object/i.test(e.text)), "the object version is told to the DM");
  assert.ok(darkAt(s, at(8, 0)) && darkAt(s, at(11, 0)), "the middle and 15 feet out (3 hexes) are dark");
  assert.ok(!darkAt(s, at(12, 0)) && !darkAt(s, at(8, 6)), "a hex past 15 feet is not");
  assert.equal(obscuredAt(s, at(8, 0)), "heavy");
  assert.equal(lightAt(s, at(8, 6)), "bright", "a place outside is as it was");
  ok(apply(s, { type: "endEffect", effect: fx.id }, DM));
  assert.ok(!darkAt(s, at(8, 0)) && lightAt(s, at(8, 0)) === "bright", "ending the spell ends the Darkness");
});

test("a second concentration spell by the caster ends it, as for any spell that needs Concentration", () => {
  const s = table();
  ok(cast(s, "pia", "darkness", { hex: at(8, 0), slot: 2 }));
  ok(cast(s, "pia", "fog-cloud", { hex: at(-4, 4), slot: 1 }));
  assert.ok(!s.effects.some((x) => x.spell === "darkness"));
});

test("lights: ambient light and a torch do not light it; outside it they do", () => {
  const s = table();
  const torch = mob(s, "Torch", at(8, 3));
  torch.light = { bright: 40, dim: 40 };
  assert.equal(lightAt(s, at(8, 1)), "bright");
  ok(cast(s, "pia", "darkness", { hex: at(8, 0), slot: 2 }));
  assert.equal(lightAt(s, at(8, 1)), "dark", "the torch is 2 hexes away and the place is in the sphere");
  assert.equal(lightAt(s, at(8, 5)), "bright", "outside the sphere the torch and the day light it as before");
});

test("seeing into it: Darkvision does not help, Blindsight and Truesight in range do, a creature outside seen from inside is as before", () => {
  const s = table();
  const inside = mob(s, "Inside", at(8, 0)), out = mob(s, "Out", at(4, 0));
  Object.assign(s.entities.pia, { senses: { darkvision: 120 } }); Object.assign(s.entities.wyn, { senses: {} });
  ok(cast(s, "pia", "darkness", { hex: at(8, 0), slot: 2 }));
  assert.deepEqual(sees(s, s.entities.wyn, inside), { see: "no", why: "obscured" });
  assert.deepEqual(sees(s, s.entities.pia, inside), { see: "no", why: "obscured" }, "Darkvision does not see through it");
  assert.equal(canSee(s, s.entities.wyn, out), "yes");
  s.entities.pia.senses = { blindsight: 60 };
  assert.equal(canSee(s, s.entities.pia, inside), "yes", "Blindsight");
  s.entities.pia.senses = { truesight: 60 };
  assert.equal(canSee(s, s.entities.pia, inside), "yes", "Truesight sees in magical Darkness");
  s.entities.pia.senses = { truesight: 20 };
  assert.deepEqual(sees(s, s.entities.pia, inside), { see: "no", why: "obscured" }, "out of range of the Truesight");
  // The monsters: a goblin with Darkvision cannot see a party creature inside it either.
  s.entities.wyn.pos = at(8, 1);
  const gob = mob(s, "Watcher", at(4, 2), { darkvision: 60 });
  assert.equal(canSee(s, gob, s.entities.wyn), "no");
});

test("Truesight does not see through fog, which Darkness shares the Heavy Obscurement with", () => {
  const s = table();
  const inside = mob(s, "Inside", at(8, 0));
  s.entities.pia.senses = { truesight: 60 };
  ok(cast(s, "wyn", "fog-cloud", { hex: at(8, 0), slot: 1 }));
  assert.deepEqual(sees(s, s.entities.pia, inside), { see: "no", why: "obscured" });
});

test("a place in it is not made out by Darkvision (the party's view), but is by Truesight", () => {
  const s = table();
  ok(cast(s, "pia", "darkness", { hex: at(8, 0), slot: 2 }));
  s.entities.wyn.senses = { darkvision: 120 };
  assert.equal(seesPlace(s, s.entities.wyn, at(8, 0), "light"), false);
  assert.equal(seesPlace(s, s.entities.wyn, at(4, 0), "light"), true);
  s.entities.wyn.senses = { truesight: 120 };
  assert.equal(seesPlace(s, s.entities.wyn, at(8, 0), "light"), true);
});

test("Daylight over a cast Darkness of level 3 or lower ends it, end to end with the SRD entries; one cast with a 4th-level slot stands until Sunburst", () => {
  const s = table();
  const low = ok(cast(s, "pia", "darkness", { hex: at(8, 0), slot: 2 }));
  assert.ok(low.ok);
  ok(cast(s, "wyn", "darkness", { hex: at(6, 3), slot: 4 }));
  assert.equal(s.effects.filter((x) => x.spell === "darkness").length, 2);
  const r = ok(cast(s, "pia", "daylight", { hex: at(7, 1), slot: 3 }));
  const left = s.effects.filter((x) => x.spell === "darkness");
  assert.equal(left.length, 1, "the level 2 one ends");
  assert.equal(left[0].level, 4, "the level 4 one stands");
  assert.equal(r.events.filter((e) => e.type === "check").length, 0, "no check");
  assert.ok(r.events.some((e) => e.type === "effectEnd" && e.name === "Darkness"));
  assert.ok(!r.events.some((e) => e.type === "manual" && /keeps no area/.test(e.text)), "nothing is left to the DM for want of an area");
  ok(cast(s, "pia", "sunburst", { hex: at(7, 1), slot: 8 }));
  assert.equal(s.effects.filter((x) => x.spell === "darkness").length, 0, "Sunburst ends it whatever its level");
});

test("the light map is shared: a cell in the sphere that a Truesight party member sees reads dark, and that member sees what is in it", () => {
  const s = table();
  const inside = mob(s, "Inside", at(8, 0));
  ok(cast(s, "pia", "darkness", { hex: at(8, 0), slot: 2 }));
  s.entities.wyn.senses = { truesight: 120 };
  assert.equal(seesPlace(s, s.entities.wyn, at(8, 0), "light"), true);
  assert.equal(canSee(s, s.entities.wyn, inside), "yes", "Truesight sees the creature in it");
  assert.equal(lightAt(s, at(8, 0)), "dark", "the place itself is dark, for every viewer");
  assert.equal(canSee(s, s.entities.pia, inside), "no", "another party member, with no such sense, does not");
});

test("a pile is loose things, not an object Darkness can be put on: picking it up would leave the dark behind", () => {
  const s = table(), pile = { id: "o-pile", def: "pile", level: s.map.levels[0].id, at: { q: 2, r: 0 }, state: CONTENT.objects.pile.initial, contents: [] };
  s.map.objects = [...(s.map.objects || []), pile];
  const r = cast(s, "wyn", "darkness", { object: "o-pile", slot: 2 });
  assert.match(r.error, /isn't worn or carried/);
});
