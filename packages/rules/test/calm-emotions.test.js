// Calm Emotions (SRD 5.2.1): each Humanoid in a 20-foot sphere makes a Charisma save; on a failure the engine gives it Immunity
// to Charmed and Frightened for the spell's Concentration. A creature of another type is untouched. The DM runs Indifference.
import assert from "node:assert/strict";
import { test } from "node:test";
import { SPELLS } from "../src/content/index.js";
import { apply, current } from "../src/engine.js";
import { immuneTo } from "../src/modifiers.js";
import { newGame } from "../src/scenario.js";

const DM = { role: "dm", userId: "dm" };
const ok = (r) => { assert.ok(r.ok, r.error); return r; };
function field(seed = 5) {
  const s = newGame(seed);
  for (const id of Object.keys(s.entities)) if (s.entities[id].side !== "party") delete s.entities[id];
  for (const k of Object.keys(s.map.levels[0].tiles)) s.map.levels[0].tiles[k] = { t: "grass" };
  s.settings.autoEngage = false;
  for (const [id, q, r] of [["wizard", 0, 0], ["fighter", 1, 0], ["rogue", 0, 1], ["cleric", 1, -1]]) ok(apply(s, { type: "place", actor: id, to: { q, r } }, DM));
  Object.assign(s.entities.cleric, { slots: { 1: 4, 2: 3, 3: 3 }, slotsMax: { 1: 4, 2: 3, 3: 3 } });
  s.entities.cleric.spells.push("calm-emotions", "bless");
  return s;
}
const spawn = (s, monster, q, r) => { const e = s.entities[ok(apply(s, { type: "spawn", monster, at: { q, r } }, DM)).events[0].id]; e.hp = e.maxHp = 300; return e; };
const fight = (s) => ok(apply(s, { type: "startEncounter", center: { q: 0, r: 0 }, radius: 10 }, DM));
const turnOf = (s, id) => { for (let i = 0; i < 40 && current(s) !== id; i++) ok(apply(s, { type: "endTurn", actor: current(s) }, DM)); assert.equal(current(s), id); };
// The cast is the cleric's action in a fight, so the cleric's turn comes first.
const cast = (s, spell, extra) => { fight(s); turnOf(s, "cleric"); return apply(s, { type: "cast", actor: "cleric", spell, slot: 2, ...extra }, DM); };

test("Calm Emotions is an assist entry: the area, the Humanoid filter and the Charisma saves are the engine's", () => {
  const def = SPELLS["calm-emotions"].def;
  assert.equal(def.tier, "assist");
  assert.equal(def.target.area.size, 20);
  assert.deepEqual(def.target.area.types, ["humanoid"]);
  assert.equal(def.roll, "save:cha");
});

// A sphere of 20 feet is four hexes across its radius: a goblin at (4,0) is inside it, one at (8,0) outside.
test("each Humanoid in the sphere makes a Charisma save; a failure gives Immunity to Charmed and Frightened, a success nothing; a beast is untouched", () => {
  const s = field(), gob = spawn(s, "bandit", 4, 0), wolf = spawn(s, "wolf", 4, -1), far = spawn(s, "bandit", 9, 0);
  const r = ok(cast(s, "calm-emotions", { hex: { q: 4, r: 0 } }));
  const saves = r.events.filter((e) => e.type === "save");
  const hit = saves.map((e) => e.id);
  assert.ok(hit.includes(gob.id), "the Humanoid in the sphere makes a save");
  assert.ok(!hit.includes(wolf.id), "a beast in the sphere makes no save");
  assert.ok(!hit.includes(far.id), "a Humanoid outside the sphere makes no save");
  for (const e of saves) for (const c of ["charmed", "frightened"]) assert.equal(immuneTo(s, s.entities[e.id], c), !e.success, `${c} on ${e.id}`);
  assert.equal(immuneTo(s, wolf, "charmed"), false);
  assert.equal(immuneTo(s, far, "frightened"), false);
});

test("the Immunity ends when the caster's Concentration on the spell ends", () => {
  // Find a seed where the goblin fails its save, so the Immunity is there to end.
  let s, gob;
  for (let seed = 1; seed < 80; seed++) {
    s = field(seed); gob = spawn(s, "bandit", 4, 0);
    const r = ok(cast(s, "calm-emotions", { hex: { q: 4, r: 0 } }));
    if (r.events.some((e) => e.type === "save" && e.id === gob.id && !e.success)) break;
    s = null;
  }
  assert.ok(s, "a failed save in some seed");
  assert.equal(immuneTo(s, gob, "charmed"), true);
  ok(apply(s, { type: "endTurn", actor: "cleric" }, DM));
  turnOf(s, "cleric");
  ok(apply(s, { type: "cast", actor: "cleric", spell: "bless", slot: 1, targets: ["fighter"] }, DM));   // a second Concentration spell ends Calm Emotions
  assert.equal(immuneTo(s, gob, "charmed"), false);
  assert.equal(immuneTo(s, gob, "frightened"), false);
});
