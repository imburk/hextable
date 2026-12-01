// #1101: a zone the engine moves each caster turn (Cloudkill, Incendiary Cloud; `zone.drift`). Built to docs/specs/rules-expansion.md,
// "Build notes: #1101, a zone that drifts". Every test goes through apply().
import assert from "node:assert/strict";
import { test } from "node:test";
import { SPELLS } from "../src/content/index.js";
import { lintEntry } from "../src/content/schema.js";
import { apply, current } from "../src/engine.js";
import { newGame } from "../src/scenario.js";
import { obscuredAt } from "../src/terrain.js";
import { zonesOf } from "../src/zones.js";
import { partyView } from "../src/vision.js";

const DM = { role: "dm", userId: "dm" };
const ok = (r) => { assert.ok(r.ok, r.error); return r; };
const lint = (def) => lintEntry("spells", def, { strict: false });
function field(seed = 5) {
  const s = newGame(seed);
  for (const id of Object.keys(s.entities)) if (s.entities[id].side !== "party") delete s.entities[id];
  for (const k of Object.keys(s.map.levels[0].tiles)) s.map.levels[0].tiles[k] = { t: "grass" };
  s.settings.autoEngage = false;
  for (const [id, q, r] of [["wizard", 0, 0], ["fighter", -3, 0], ["rogue", -4, 4], ["cleric", -3, 3]]) ok(apply(s, { type: "place", actor: id, to: { q, r } }, DM));
  const slots = { 1: 4, 2: 3, 3: 3, 4: 3, 5: 3, 6: 2, 7: 1, 8: 2 };
  Object.assign(s.entities.wizard, { slots: { ...slots }, slotsMax: { ...slots } });
  s.entities.wizard.spells.push("cloudkill", "incendiary-cloud", "flaming-sphere");
  for (const e of Object.values(s.entities)) e.hp = e.maxHp = 300;
  return s;
}
const spawn = (s, monster, q, r) => { const e = s.entities[ok(apply(s, { type: "spawn", monster, at: { q, r } }, DM)).events[0].id]; e.hp = e.maxHp = 300; return e; };
const fight = (s) => ok(apply(s, { type: "startEncounter", center: { q: 0, r: 0 }, radius: 14 }, DM));
const turnOf = (s, id) => { for (let i = 0; i < 40 && current(s) !== id; i++) ok(apply(s, { type: "endTurn", actor: current(s) }, DM)); assert.equal(current(s), id); };
const cloud = (s, name) => s.effects.find((x) => x.name === name);
const origin = (s, name) => { const o = cloud(s, name).zone.origin; return [o.q, o.r]; };

test("the two spells are zones that drift, still assist, and lint clean", () => {
  for (const [id, choose] of [["cloudkill", undefined], ["incendiary-cloud", true]]) {
    const def = SPELLS[id].def;
    assert.equal(def.tier, "assist");
    assert.deepEqual(def.zone.drift, choose ? { feet: 10, choose: true } : { feet: 10 });
    assert.deepEqual(def.zone.on, ["enter", "turnEnd"]);
    assert.equal(def.zone.once, "turn");
    assert.equal(def.terrain.obscured, "heavy");
    assert.deepEqual(lint(def), []);
    assert.match(def.text, /strong wind/i, "what is left to the DM is said");
  }
});

test("the lint refuses a drift that is not a drift", () => {
  const base = structuredClone(SPELLS.cloudkill.def);
  const bad = (f) => { const d = structuredClone(base); f(d); return lint(d).join("|"); };
  assert.match(bad((d) => { d.zone.drift.feet = 7; }), /zone.drift/);
  assert.match(bad((d) => { d.zone.drift.feet = 35; }), /zone.drift/);
  assert.match(bad((d) => { d.zone.drift.choose = false; }), /zone.drift/);
  assert.match(bad((d) => { d.zone.drift.far = 1; }), /zone.drift/);
  assert.match(bad((d) => { d.zone.move = 30; }), /zone.drift/);
  assert.match(bad((d) => { d.target.area = { shape: "cube", size: 20 }; }), /zone.drift/);
  assert.match(bad((d) => { d.zone.on = ["turnEnd"]; }), /zone.drift/);
  assert.match(bad((d) => { d.zone.ward = true; }), /zone/);
});

test("Cloudkill in a fight drifts 10 ft straight away from its caster at the caster's turn start; a creature it moves onto saves once, one it leaves is no longer obscured", () => {
  const s = field(), near = spawn(s, "goblin-warrior", 1, 0), onto = spawn(s, "goblin-warrior", 10, 0);
  fight(s); turnOf(s, "wizard");
  // Centre (5,0): radius 4 holds (1,0) and not (10,0); the caster at (0,0) is outside it.
  const cast = ok(apply(s, { type: "cast", actor: "wizard", spell: "cloudkill", slot: 5, hex: { q: 5, r: 0 } }, DM));
  assert.equal(cast.events.some((e) => e.type === "zone"), false, "casting is the cast's own save, not a zone go");
  const fx = cloud(s, "Cloudkill");
  assert.deepEqual(origin(s, "Cloudkill"), [5, 0]);
  assert.equal(obscuredAt(s, near.pos), "heavy");
  assert.equal(obscuredAt(s, onto.pos), null);
  assert.equal(fx.zone.due, undefined);
  const saved = (ev, id) => ev.filter((e) => e.type === "zone" && e.id === id);
  // The caster's turn ends and the others take theirs: only the caster's next turn moves the cloud.
  let drifted = null;
  for (let i = 0; i < 40 && !drifted; i++) {
    const r = ok(apply(s, { type: "endTurn", actor: current(s) }, DM));
    if (r.events.some((e) => e.type === "zoneMoved")) drifted = r;
    else assert.deepEqual(origin(s, "Cloudkill"), [5, 0], "only its caster's turn moves it");
  }
  assert.ok(drifted, "it moved");
  assert.equal(current(s), "wizard");
  assert.deepEqual(origin(s, "Cloudkill"), [7, 0], "10 feet is two hexes, straight away from the caster at (0,0)");
  assert.deepEqual([fx.terrain.origin.q, fx.terrain.origin.r], [7, 0], "the obscured area moved with it");
  assert.equal(fx.terrain.hexes.length, fx.zone.hexes.length);
  assert.deepEqual([...fx.terrain.hexes].sort(), [...fx.zone.hexes].sort());
  const moved = drifted.events.filter((e) => e.type === "zoneMoved");
  assert.equal(moved.length, 1);
  assert.deepEqual([moved[0].from, moved[0].to], [{ q: 5, r: 0 }, { q: 7, r: 0 }]);
  assert.equal(saved(drifted.events, onto.id).length, 1, "the creature it moved onto saved, once");
  assert.equal(saved(drifted.events, near.id).length, 0, "one that was inside and left is not made to save");
  assert.equal(obscuredAt(s, near.pos), null, "a creature it left is no longer obscured");
  assert.equal(obscuredAt(s, onto.pos), "heavy");
  assert.notEqual(fx.zone.last[onto.id], undefined, "and it has had this turn's one go");
});

test("out of a fight there are no turns, so nothing drifts", () => {
  const s = field();
  spawn(s, "goblin-warrior", 11, 0);
  fight(s); turnOf(s, "wizard");
  ok(apply(s, { type: "cast", actor: "wizard", spell: "cloudkill", slot: 5, hex: { q: 5, r: 0 } }, DM));
  ok(apply(s, { type: "endEncounter" }, DM));
  assert.ok(!s.encounter && cloud(s, "Cloudkill"), "the fight is over and the cloud lasts");
  const was = origin(s, "Cloudkill");
  ok(apply(s, { type: "advanceTime", minutes: 3 }, DM));
  assert.deepEqual(origin(s, "Cloudkill"), was);
});

test("Incendiary Cloud: the move is due at the caster's turn start, made once with moveZone drift, and refused when not due, too short, too long or toward the caster", () => {
  const s = field();
  spawn(s, "goblin-warrior", 11, 0);
  fight(s); turnOf(s, "wizard");
  ok(apply(s, { type: "cast", actor: "wizard", spell: "incendiary-cloud", slot: 8, hex: { q: 5, r: 0 } }, DM));
  const fx = cloud(s, "Incendiary Cloud"), go = (to, o = {}) => apply(s, { type: "moveZone", actor: "wizard", drift: true, to, ...o }, DM);
  assert.match(go({ q: 7, r: 0 }).error, /no move due/, "not due on the turn it was cast");
  ok(apply(s, { type: "endTurn", actor: "wizard" }, DM));
  turnOf(s, "wizard");
  assert.equal(fx.zone.due, true, "marked due as the turn starts");
  assert.deepEqual(origin(s, "Incendiary Cloud"), [5, 0], "and not made");
  const before = structuredClone(s.effects.map((x) => x.zone));
  for (const [to, why] of [[{ q: 6, r: 0 }, /exactly 10 ft/], [{ q: 9, r: 0 }, /exactly 10 ft/], [{ q: 3, r: 0 }, /away from/], [{ q: 3, r: 1 }, /away from/], [undefined, /Pick where/]]) {
    assert.match(go(to).error ?? "", why, JSON.stringify(to));
  }
  assert.deepEqual(s.effects.map((x) => x.zone), before, "a refusal changes nothing");
  assert.match(apply(s, { type: "moveZone", actor: "wizard", drift: "yes", to: { q: 7, r: 0 } }, DM).error, /drift/);
  assert.match(apply(s, { type: "moveZone", actor: "fighter", drift: true, to: { q: 7, r: 0 } }, DM).error, /no cloud/);
  const budget = structuredClone(s.encounter.budget);
  // Sideways is allowed: (6,1) is 2 hexes from (5,0) and farther from the caster.
  const r = ok(go({ q: 6, r: 1 }, {}));
  assert.deepEqual(origin(s, "Incendiary Cloud"), [6, 1], "moved");
  assert.equal(fx.zone.due, undefined, "made once");
  assert.deepEqual(s.encounter.budget, budget, "no Bonus Action or action spent");
  assert.equal(r.events.filter((e) => e.type === "zoneMoved").length, 1);
  assert.match(go({ q: 8, r: 1 }).error, /no move due/, "once per due drift");
  assert.deepEqual([fx.terrain.origin.q, fx.terrain.origin.r], [6, 1]);
});

test("Incendiary Cloud not moved by the caster's turn end goes straight away from the caster then, and only the DM is told", () => {
  const s = field();
  spawn(s, "goblin-warrior", 11, 0);
  fight(s); turnOf(s, "wizard");
  ok(apply(s, { type: "cast", actor: "wizard", spell: "incendiary-cloud", slot: 8, hex: { q: 5, r: 0 } }, DM));
  ok(apply(s, { type: "endTurn", actor: "wizard" }, DM));
  turnOf(s, "wizard");
  const fx = cloud(s, "Incendiary Cloud");
  assert.equal(fx.zone.due, true);
  const r = ok(apply(s, { type: "endTurn", actor: "wizard" }, DM));
  assert.deepEqual(origin(s, "Incendiary Cloud"), [7, 0]);
  assert.equal(fx.zone.due, undefined);
  const note = r.events.find((e) => e.type === "manual" && e.name === "Incendiary Cloud");
  assert.ok(note && note.partial === true, "a partial note: the DM's alone");
  assert.match(note.text, /turn's end/);
  turnOf(s, "wizard");
  assert.equal(fx.zone.due, true, "due again the next turn");
});

test("a cloud of a caster whose Concentration is lost ends, and its obscurement with it", () => {
  const s = field();
  spawn(s, "goblin-warrior", 11, 0);
  fight(s); turnOf(s, "wizard");
  ok(apply(s, { type: "cast", actor: "wizard", spell: "cloudkill", slot: 5, hex: { q: 5, r: 0 } }, DM));
  const pos = { q: 1, r: 0, z: 0 };
  assert.equal(obscuredAt(s, pos), "heavy");
  ok(apply(s, { type: "endTurn", actor: "wizard" }, DM)); turnOf(s, "wizard");
  ok(apply(s, { type: "cast", actor: "wizard", spell: "flaming-sphere", slot: 2, hex: { q: 2, r: 2 } }, DM));
  assert.equal(cloud(s, "Cloudkill"), undefined, "casting another Concentration spell ends it");
  assert.equal(zonesOf(s).some((x) => x.name === "Cloudkill"), false);
  assert.equal(obscuredAt(s, pos), null);
});

test("the reader says what a drift does, and its number is read as a number", async () => {
  const { readEntry } = await import("../src/content/reader.js");
  for (const [id, words] of [["cloudkill", /moves 10 feet away from the caster/], ["incendiary-cloud", /marked due to move 10 feet/]]) {
    const r = readEntry("spell", SPELLS[id].def);
    const text = JSON.stringify(r);
    assert.match(text, words, id);
    assert.ok(!/problem|not an object/i.test(JSON.stringify(r.problems ?? [])), id);
  }
});

// vision.js keeps the party's view while its signature is the same, and the signature names a fog by its effect id only: a fog that moves under a creature that stands still is not noticed. A one-line change to
// `signature` (add `fx.terrain.origin`) outside this job's files; DEBT T143. The test is `todo` until it is made, and says what is true then.
test("the party's view is the same cached as built fresh after a cloud drifts onto and off creatures that stand still", () => {
  const s = field();
  s.settings.sight = "light";
  const left = spawn(s, "goblin-warrior", 1, 0), onto = spawn(s, "goblin-warrior", 10, 0);
  fight(s); turnOf(s, "wizard");
  ok(apply(s, { type: "cast", actor: "wizard", spell: "cloudkill", slot: 5, hex: { q: 5, r: 0 } }, DM));
  partyView(s);
  for (let i = 0; i < 40 && origin(s, "Cloudkill")[0] === 5; i++) ok(apply(s, { type: "endTurn", actor: current(s) }, DM));
  const fresh = partyView(structuredClone(s)).creatures, cached = partyView(s).creatures;
  assert.deepEqual([cached.has(left.id), cached.has(onto.id)], [fresh.has(left.id), fresh.has(onto.id)]);
});

// Review of #1102: a drift left due when the fight ends is gone with it, and `moveZone drift` is only for the caster's turn in a fight.
test("a due drift goes with the fight, and moveZone drift is refused out of a fight", () => {
  const s = field();
  spawn(s, "goblin-warrior", 11, 0);
  fight(s); turnOf(s, "wizard");
  ok(apply(s, { type: "cast", actor: "wizard", spell: "incendiary-cloud", slot: 8, hex: { q: 5, r: 0 } }, DM));
  ok(apply(s, { type: "endTurn", actor: "wizard" }, DM));
  turnOf(s, "wizard");
  const fx = cloud(s, "Incendiary Cloud");
  assert.equal(fx.zone.due, true);
  ok(apply(s, { type: "endEncounter" }, DM));
  assert.equal(s.encounter, null);
  assert.equal(fx.zone.due, undefined, "the due drift ended with the fight");
  fx.zone.due = true;          // even a stray flag is not a licence out of a fight
  assert.match(apply(s, { type: "moveZone", actor: "wizard", drift: true, to: { q: 7, r: 0 } }, DM).error, /in a fight/);
});

// #1103: a player is sent a drift (and that it is due) only for a zone of the party's own creature, so its player can choose; of a monster's, never.
test("players are sent drift and due for a party caster's cloud only", async () => {
  const { view } = await import("../src/view.js");
  const s = field();
  s.settings.sight = "rooms";
  const gob = spawn(s, "goblin-warrior", 11, 0);
  gob.spells = [...(gob.spells ?? []), "incendiary-cloud"];
  fight(s); turnOf(s, "wizard");
  ok(apply(s, { type: "cast", actor: "wizard", spell: "incendiary-cloud", slot: 8, hex: { q: 5, r: 0 } }, DM));
  ok(apply(s, { type: "endTurn", actor: "wizard" }, DM));
  turnOf(s, "wizard");
  const mine = cloud(s, "Incendiary Cloud");
  // A monster's cloud, laid by hand beside it, due as well.
  const theirs = structuredClone(mine); theirs.id = "fx-gob"; theirs.source = gob.id; theirs.parts = []; s.effects.push(theirs);
  const v = view(s, { role: "player", userId: s.entities.wizard.owner ?? "p1" });
  const zones = JSON.stringify(v);
  assert.ok(zones.includes('"due":true'), "the party caster's due drift is sent");
  const records = (v.effects ?? v.zones ?? []).filter((z) => z.zone);
  assert.equal(records.filter((z) => z.zone.due).length, 1, "only one: the party's");
});
