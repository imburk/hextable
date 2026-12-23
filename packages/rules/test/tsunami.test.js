// #1113: Tsunami's wall that moves, carries and wanes (`zone.drift.carry`, `zone.wane`, `zone.once: "round"`). Built to docs/specs/rules-expansion.md,
// "Build notes: #1113, Tsunami's wave". Every test goes through apply(). The victims are the party's own creatures (nobody takes a turn but by endTurn), put in the wall.
import assert from "node:assert/strict";
import { test } from "node:test";
import { SPELLS } from "../src/content/index.js";
import { lintEntry } from "../src/content/schema.js";
import { readEntry } from "../src/content/reader.js";
import { apply, current } from "../src/engine.js";
import { newGame } from "../src/scenario.js";
import { holds } from "../src/zones.js";
import { HOOKS } from "../src/engine/resolve.js";

const DM = { role: "dm", userId: "dm" };
const ok = (r) => { assert.ok(r.ok, r.error); return r; };
const lint = (def) => lintEntry("spells", def, { strict: false });
const ABIL = ["str", "dex", "con", "int", "wis", "cha"];
const weak = (e) => { e.saveBonus = Object.fromEntries(ABIL.map((k) => [k, -50])); };
const strong = (e) => { e.saveBonus = Object.fromEntries(ABIL.map((k) => [k, 50])); };

// The caster at the origin, a wall cast at (6, 0) (across the line from the caster, 50 feet thick: q 2 to 11 on row 0, a hex being 5 feet; it slants as an axial line does), the party's others put where the test says.
// The fight's arena is the 6 hexes round (0, 0): the party's creatures are put at row 3 and beyond, outside it, where nothing locks them, and a foe stands in the wall inside it. The wall is cast with no foe
// in it, so no fight starts (#2057), and then the DM places the foe and calls the fight (`cast`, below). Cast at a foe, the fight would hold every party creature the wave catches, however far, and its
// arena would widen to them, so that the wall could not carry them. The caster is put last in the order, so the wall moves on its second turn.
function field(where = {}) {
  const s = newGame(5);
  for (const id of Object.keys(s.entities)) if (s.entities[id].side !== "party") delete s.entities[id];
  for (let q = -90; q <= 90; q++) for (let r = -90; r <= 90; r++) if (Math.abs(q + r) <= 90) s.map.levels[0].tiles[`${q},${r}`] = { t: "grass" };
  s.settings.autoEngage = false;
  for (const [id, [q, r]] of Object.entries({ wizard: [0, 0], fighter: [-2, 1], rogue: [-4, 4], cleric: [-3, 0], ...where })) ok(apply(s, { type: "place", actor: id, to: { q, r } }, DM));
  Object.assign(s.entities.wizard, { slots: { 8: 2 }, slotsMax: { 8: 2 } });
  s.entities.wizard.spells.push("tsunami");
  for (const e of Object.values(s.entities)) { e.hp = e.maxHp = 900; weak(e); }
  for (const id of ["fighter", "rogue", "cleric"]) s.entities[id].abil.dex = 40;
  s.entities.wizard.abil.dex = 1;
  return s;
}
// The cast (a minute long, so never made in a fight), then the foe in the wall and the fight, both by the DM.
function cast(s, at = { q: 6, r: 0 }) {
  const r = ok(apply(s, { type: "cast", actor: "wizard", spell: "tsunami", slot: 8, hex: at }, DM));
  assert.equal(s.encounter, null, "no foe was caught: no fight yet (#2057)");
  const bait = ok(apply(s, { type: "spawn", monster: "goblin-warrior", at: { q: 3, r: 0 }, name: "Bait" }, DM)).events[0].id;
  const b = s.entities[bait];
  b.hp = b.maxHp = 900; weak(b); b.initBonus = 40;      // ahead of the caster in the order, so that the wall has not moved when the fight opens
  ok(apply(s, { type: "startEncounter", center: { q: 0, r: 0 } }, DM));
  return r;
}
const wave = (s) => s.effects.find((x) => x.spell === "tsunami");
// Take turns until the caster's next turn starts: the events of the call that did it, the wall's move among them.
function nextDrift(s) {
  for (let i = 0; i < 40; i++) {
    const r = ok(apply(s, { type: "endTurn", actor: current(s) }, DM));
    if (r.events.some((e) => e.type === "zoneMoved")) return r.events;
  }
  assert.fail("the wall did not move");
}
const zoneEvents = (ev, id) => ev.filter((e) => e.type === "zone" && e.id === id);
const dmg = (ev, id) => ev.filter((e) => e.type === "damage" && e.target === id);
const endOwnTurn = (s) => ok(apply(s, { type: "endTurn", actor: "wizard" }, DM));

test("Tsunami is a zone that drifts 50 feet and carries, wanes 50 feet and 1d10 a turn, is still assist, and lints clean", () => {
  const def = SPELLS.tsunami.def;
  assert.equal(def.tier, "assist");
  assert.deepEqual(def.zone.drift, { feet: 50, carry: true });
  assert.deepEqual(def.zone.wane, { height: 50, dice: 1 });
  assert.deepEqual(def.zone.on, []);
  assert.equal(def.zone.once, "round");
  assert.equal(def.zone.atCast, true);
  assert.equal(def.target.area.height, 300, "the SRD's 300 feet, six drops of 50 to the end");
  assert.deepEqual(lint(def), []);
  assert.match(def.text, /The DM runs/);
  const read = readEntry("spells", def, {});
  assert.deepEqual(read.problems ?? [], []);
  const said = read.lines.join("\n");
  assert.match(said, /moves 50 feet away from the caster/); assert.match(said, /height drops by 50 feet/); assert.match(said, /once a round/);
});

test("the lint refuses a wall that is not one", () => {
  const base = structuredClone(SPELLS.tsunami.def);
  const bad = (f) => { const d = structuredClone(base); f(d); return lint(d).join("|"); };
  assert.equal(bad(() => {}), "");
  assert.match(bad((d) => { d.zone.wane.dice = 4; }), /zone.wane/);
  assert.match(bad((d) => { d.zone.wane.dice = 0; }), /zone.wane/);
  assert.match(bad((d) => { d.zone.wane.height = 7; }), /zone.wane/);
  assert.match(bad((d) => { d.zone.wane.far = 1; }), /zone.wane/);
  assert.match(bad((d) => { delete d.zone.drift.carry; }), /zone.drift|zone.wane/, "a wane needs a carry");
  assert.match(bad((d) => { d.zone.effects = [{ save: "str", onFail: [{ damage: "5d10+2", type: "bludgeoning" }] }]; }), /plain dice/);
  assert.match(bad((d) => { d.zone.on = ["enter"]; }), /zone.drift.carry/);
  assert.match(bad((d) => { d.zone.drift.choose = true; }), /zone.drift/);
  assert.match(bad((d) => { d.zone.drift.feet = 55; }), /zone.drift/);
  assert.match(bad((d) => { d.zone.once = "round"; delete d.zone.drift.carry; delete d.zone.wane; }), /zone.once|zone.drift|zone.on/);
  assert.match(bad((d) => { d.target.area.placed = false; }), /zone.drift.carry/);
  assert.match(bad((d) => { d.zone.move = 30; }), /zone/);
  // a cloud may not drift 50 feet, a wall may not roll
  const cloud = structuredClone(SPELLS.cloudkill.def); cloud.zone.drift.feet = 50;
  assert.match(lint(cloud).join("|"), /zone.drift/);
  const noCarry = structuredClone(SPELLS.cloudkill.def); noCarry.zone.wane = { height: 5, dice: 1 };
  assert.match(lint(noCarry).join("|"), /zone.wane/);
});

test("the cast is the cast's own: 6d10, half on a save, and the wall stands where it was put with its 300 feet", () => {
  const s = field({ fighter: [6, 3], rogue: [6, 6], cleric: [40, 0] });
  strong(s.entities.rogue); weak(s.entities.fighter);
  const r = cast(s);
  const f = dmg(r.events, "fighter")[0], g = dmg(r.events, "rogue")[0];
  assert.equal(f.dice.length, 6); assert.equal(g.amount, Math.floor(g.rolled / 2));
  assert.equal(dmg(r.events, "cleric").length, 0, "outside the wall (it is 50 feet thick)");
  assert.equal(r.events.some((e) => e.type === "zone"), false, "appearing is the cast's save, not the zone's");
  const z = wave(s).zone;
  assert.deepEqual(z.origin, { q: 6, r: 0, z: 0 });
  assert.equal(z.area.height, 300);
  assert.deepEqual(z.on, []);
  assert.deepEqual(z.wane, { height: 50, dice: 1 });
  assert.equal(z.steps[0].onFail[0].damage, "5d10", "the zone's own steps are the later wave's, not the cast's");
});

test("at the start of the caster's next turn the wall and everything in it move 50 feet away, each creature in it saves once for 5d10; one outside and out of the way is untouched", () => {
  const s = field({ fighter: [6, 3], rogue: [6, 6], cleric: [-3, 0] });
  strong(s.entities.rogue); weak(s.entities.fighter);
  cast(s);
  const hp0 = { fighter: s.entities.fighter.hp, rogue: s.entities.rogue.hp, cleric: s.entities.cleric.hp };
  const before = wave(s).zone.hexes.length;
  const ev = nextDrift(s);
  const z = wave(s).zone;
  assert.deepEqual([z.origin.q, z.origin.r], [16, 0], "10 steps of 5 feet straight away from the caster");
  assert.equal(z.hexes.length, before, "the wall keeps its shape");
  assert.ok(z.hexes.includes("16,0") && !z.hexes.includes("6,0"));
  const moved = ev.find((e) => e.type === "zoneMoved");
  assert.deepEqual([moved.from.q, moved.to.q], [6, 16]);
  assert.deepEqual([s.entities.fighter.pos.q, s.entities.fighter.pos.r], [16, 3], "carried by the same offset");
  assert.deepEqual([s.entities.rogue.pos.q, s.entities.rogue.pos.r], [16, 6]);
  assert.ok(holds(s, wave(s), s.entities.fighter));
  assert.deepEqual([s.entities.cleric.pos.q, s.entities.cleric.pos.r], [-3, 0], "behind the caster");
  const mv = ev.filter((e) => e.type === "moved" && e.forced);
  assert.deepEqual(mv.map((e) => e.id).filter((id) => s.entities[id].name !== "Bait").sort(), ["fighter", "rogue"], "the party's creatures, outside the arena, and the foe the arena lets go as far as its edge (below)");
  assert.equal(mv.find((e) => e.id === "fighter").path.length, 10);
  assert.equal(zoneEvents(ev, "fighter").length, 1, "once a round, not once for each of the ten steps");
  const f = dmg(ev, "fighter")[0];
  assert.equal(f.dice.length, 5); assert.equal(f.dtype, "bludgeoning"); assert.equal(f.amount, f.dice.reduce((n, d) => n + d.value, 0), "no half: the save is all or nothing");
  assert.equal(dmg(ev, "rogue").length, 0, "a creature that saves takes nothing");
  assert.ok(ev.some((e) => e.type === "save" && e.id === "rogue" && e.success));
  assert.equal(s.entities.fighter.hp, hp0.fighter - f.amount);
  assert.equal(s.entities.cleric.hp, hp0.cleric);
  assert.equal(ev.some((e) => e.type === "fall"), false, "no fall inside the water");
});

// The wall's front at row `r`: the largest q the wall holds there.
const front = (s, r) => Math.max(...wave(s).zone.hexes.map((k) => k.split(",").map(Number)).filter((h) => h[1] === r).map((h) => h[0]));
const put = (s, id, q, r) => ok(apply(s, { type: "place", actor: id, to: { q, r } }, DM));

test("a creature in the wall's way is entered by it, saves once, and is carried on for the rest of the move", () => {
  const s = field({ fighter: [12, 3] });      // the wall's front at row 3 is q 9: the fighter stands 3 hexes ahead and is overtaken at the third step
  cast(s);
  assert.equal(front(s, 3), 9);
  assert.ok(!holds(s, wave(s), s.entities.fighter));
  const ev = nextDrift(s);
  assert.equal(zoneEvents(ev, "fighter").length, 1);
  assert.equal(dmg(ev, "fighter")[0].dice.length, 5);
  assert.equal(s.entities.fighter.pos.q, 19, "once inside, it goes on with the wall for the 7 steps left");
  assert.ok(holds(s, wave(s), s.entities.fighter));
  assert.equal(ev.filter((e) => e.type === "moved" && e.id === "fighter")[0].path.length, 7, "the 7 steps it was carried");
});

test("the wall moves only on its caster's turns", () => {
  const s = field({ fighter: [6, 3] });
  cast(s);
  const at = () => [wave(s).zone.origin.q, wave(s).zone.origin.r];
  assert.deepEqual(at(), [6, 0]);
  let moved = 0;
  for (let i = 0; i < 12; i++) {
    const was = at(), who = current(s), r = ok(apply(s, { type: "endTurn", actor: who }, DM));
    const m = r.events.some((e) => e.type === "zoneMoved");
    if (m) { moved++; assert.equal(current(s), "wizard", "it moved as the caster's turn started"); assert.equal(who !== "wizard", true); } else assert.deepEqual(at(), was);
  }
  assert.ok(moved >= 2);
});

test("a creature the wall catches is hit once a round, though it was in the wall at the start, on the way and at the end of the move", () => {
  const s = field({ fighter: [6, 3] });
  cast(s);
  const ev = nextDrift(s);
  assert.equal(zoneEvents(ev, "fighter").length, 1);
  assert.equal(wave(s).zone.last["fighter/round"], `${s.encounter.id}:${s.encounter.round}`);
});

test("at the end of the turn it moved on the wall loses 50 feet and 1d10; each later move saves for the lesser dice; at 0 feet the spell ends with its zone", () => {
  const s = field({ fighter: [6, 3] });
  cast(s);
  const fx = wave(s);
  let ev = nextDrift(s);
  assert.equal(wave(s).zone.area.height, 300, "the height drops at the turn's end, not before");
  assert.equal(dmg(ev, "fighter")[0].dice.length, 5);
  endOwnTurn(s);
  assert.equal(wave(s).zone.area.height, 250);
  assert.equal(wave(s).zone.steps[0].onFail[0].damage, "4d10");
  const sizes = [];
  for (let n = 4; n >= 0; n--) {
    ev = nextDrift(s);
    sizes.push(dmg(ev, "fighter")[0]?.dice.length ?? 0);
    if (n === 0) assert.equal(zoneEvents(ev, "fighter").length, 0, "the sixth wave has no dice: no go at all");
    const r = endOwnTurn(s);
    if (n > 1) assert.equal(wave(s).zone.steps[0].onFail[0].damage, `${n - 1}d10`);
    else if (n === 1) assert.deepEqual(wave(s).zone.steps, [], "no dice left: the zone has nothing to run");
    else assert.ok(r.events.some((e) => e.type === "effectEnd" && e.fx === fx.id), "the spell ends at 0 feet");
  }
  assert.deepEqual(sizes, [4, 3, 2, 1, 0], "the dice of each later wave: with the first move's 5d10, 5, 4, 3, 2, 1 and none; the cast's 6d10 before them");
  assert.equal(wave(s), undefined);
  assert.ok(!(s.effects ?? []).some((x) => x.zone && x.spell === "tsunami"), "no wall left");
});

test("the wall's six moves are the SRD's 300 feet: it ends at the sixth turn's end, not before", () => {
  const s = field({ fighter: [6, 3] });
  cast(s);
  let moves = 0;
  while (wave(s) && moves < 10) { nextDrift(s); moves++; if (wave(s)) endOwnTurn(s); else break; }
  assert.equal(moves, 6);
});

test("a creature the wall would carry onto an occupied space goes to the nearest free one; two never share a space", () => {
  const s = field({ fighter: [9, 3], rogue: [10, 3] });      // the fighter at the wall's front, the rogue just ahead: the first step puts the wall over the rogue, and the fighter's way is the rogue's space
  cast(s);
  assert.equal(front(s, 3), 9);
  nextDrift(s);
  const a = s.entities.fighter.pos, b = s.entities.rogue.pos;
  assert.notDeepEqual([a.q, a.r], [b.q, b.r]);
  assert.ok(holds(s, wave(s), s.entities.fighter) && holds(s, wave(s), s.entities.rogue));
});

test("a creature the wall cannot carry (the locked arena of its fight) is left where it is, told to the DM, and still takes its go", () => {
  const s = field({ fighter: [6, 3] });
  cast(s);
  const ev = nextDrift(s);
  const bait = Object.values(s.entities).find((e) => e.name === "Bait");
  assert.ok(bait.pos.q <= 6, "the foe in the arena stays in it");
  assert.ok(ev.some((e) => e.type === "manual" && /could not carry Bait/.test(e.text)), "the DM is told");
  assert.equal(zoneEvents(ev, bait.id).length, 1, "it was in the wall as it moved");
  const path = ev.find((e) => e.type === "moved" && e.id === bait.id)?.path ?? [];
  assert.ok(path.length > 0 && path.length < 10 && path.every((h) => h.q <= 6), "it went as far as the arena's edge, and the move told is the move made");
});

test("a Gargantuan creature in the wall is carried but is not made to save, and the DM is told", () => {
  const s = field({ fighter: [6, 3], rogue: [6, 6] });
  s.entities.fighter.size = "gargantuan";
  cast(s);
  const ev = nextDrift(s);
  assert.equal(zoneEvents(ev, "fighter").length, 0);
  assert.ok(ev.some((e) => e.type === "manual" && /Gargantuan/.test(e.text) && new RegExp(s.entities.fighter.name).test(e.text)), "the DM is told");
  assert.equal(s.entities.fighter.pos.q, 16, "carried all the same");
  assert.equal(zoneEvents(ev, "rogue").length, 1);
});

test("a flier in the wall is carried at its own height", () => {
  const s = field({ fighter: [6, 3] });
  cast(s);
  const f = s.entities.fighter;
  f.pos = { ...f.pos, z: 40 };
  f.speeds = { fly: 60 };
  nextDrift(s);
  assert.equal(s.entities.fighter.pos.q, 16);
  assert.equal(s.entities.fighter.pos.z, 40);
});

test("a creature above the wall's height is not in it", () => {
  const s = field({ fighter: [6, 3] });
  cast(s);
  const f = s.entities.fighter;
  assert.ok(holds(s, wave(s), f));
  f.pos = { ...f.pos, z: 290 };
  assert.ok(holds(s, wave(s), f), "the wall is 300 feet high");
  wave(s).zone.area.height = 250;
  assert.ok(!holds(s, wave(s), f), "and 50 feet lower a turn later");
});

test("if the spell ends in the middle of the move (the caster loses Concentration to a creature the wall entered), those already carried are told of, and the move stops", () => {
  // The wall's own geometry never brings it onto its caster, so the case is made: the fighter, which stands ahead of the wall, is made the caster after the cast, and the wave is made to end Concentration (an
  // `endConcentration` step in the zone's own steps). The drift is asked for as the fighter's turn would, from a place west of the wall (the fighter's own place is ahead of it).
  const s = field({ fighter: [12, 3], rogue: [6, 6] });
  cast(s);
  const fx = wave(s);
  fx.source = "fighter";
  fx.zone.steps = [{ endConcentration: true }];
  const west = { ...s.entities.fighter, pos: { q: -20, r: 3, z: 0 } };
  const ev = [];
  HOOKS.drift(s, ev, west, "start");
  assert.equal(wave(s), undefined, "the spell ended in the middle of the move");
  assert.ok(ev.some((e) => e.type === "effectEnd"));
  const moved = ev.filter((e) => e.type === "moved" && e.forced);
  const r = moved.find((m) => m.id === "rogue");
  assert.ok(r && r.path.length >= 2 && r.path.length < 10, "the rogue, carried before it ended, is told of, with the steps it made");
  assert.deepEqual([s.entities.rogue.pos.q, s.entities.rogue.pos.r], [r.path.at(-1).q, r.path.at(-1).r], "the move told is where it is");
});

test("a crowded front: three carried creatures in a row at the front and a goblin right ahead of them never share a space", () => {
  const probe = field();
  cast(probe);
  const f0 = front(probe, 0);
  const s = field({ fighter: [f0, 0], rogue: [f0 - 1, 0], cleric: [f0 - 2, 0] });
  const goblin = ok(apply(s, { type: "spawn", monster: "goblin-warrior", at: { q: f0 + 1, r: 0 }, name: "Blocker" }, DM)).events[0].id;
  s.entities[goblin].hp = s.entities[goblin].maxHp = 900;
  cast(s);
  nextDrift(s);
  const spots = Object.values(s.entities).filter((e) => !e.dead && e.pos).map((e) => `${e.pos.q},${e.pos.r},${e.pos.z}`);
  assert.equal(new Set(spots).size, spots.length, "no two creatures in one space");
});
