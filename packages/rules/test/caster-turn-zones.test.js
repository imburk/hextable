// #1115: zones that go off at the start or end of their CASTER's turns (`zone.on: ["casterTurnStart" | "casterTurnEnd"]`, `zone.phases`): Earthquake and Storm of Vengeance. Built to
// docs/specs/rules-expansion.md, "Build notes: #1115, caster-turn zones". Every game test goes through apply(); the party's creatures stand in the area, a foe keeps the fight going.
import assert from "node:assert/strict";
import { test } from "node:test";
import { SPELLS } from "../src/content/index.js";
import { lintEntry } from "../src/content/schema.js";
import { readEntry } from "../src/content/reader.js";
import { apply, current } from "../src/engine.js";
import { newGame } from "../src/scenario.js";
import { difficultAt, obscuredAt } from "../src/terrain.js";
import { startEffect } from "../src/durations.js";
import { HOOKS } from "../src/engine/resolve.js";

const DM = { role: "dm", userId: "dm" };
const ok = (r) => { assert.ok(r.ok, r.error); return r; };
const lint = (def) => lintEntry("spells", def, { strict: false });
const ABIL = ["str", "dex", "con", "int", "wis", "cha"];
const bonus = (e, n) => { e.saveBonus = Object.fromEntries(ABIL.map((k) => [k, n])); };

// The caster at the origin, the party's others near it (the cleric far outside a 300-foot-radius cloud: 70 hexes), a foe 3 hexes away so the cast starts a fight. Everyone has 900 Hit Points and fails
// every save but the caster's (its saves are +50 so its Concentration holds), unless a test says otherwise.
function field(spell, level, where = {}) {
  const s = newGame(5);
  for (const id of Object.keys(s.entities)) if (s.entities[id].side !== "party") delete s.entities[id];
  for (let q = -90; q <= 90; q++) for (let r = -90; r <= 90; r++) if (Math.abs(q + r) <= 90) s.map.levels[0].tiles[`${q},${r}`] = { t: "grass" };
  s.settings.autoEngage = false; s.settings.strikeFirst = "all";
  for (const [id, [q, r]] of Object.entries({ wizard: [0, 0], fighter: [-2, 1], rogue: [-4, 4], cleric: [70, 0], ...where })) ok(apply(s, { type: "place", actor: id, to: { q, r } }, DM));
  Object.assign(s.entities.wizard, { slots: { [level]: 2 }, slotsMax: { [level]: 2 } });
  s.entities.wizard.spells.push(spell);
  ok(apply(s, { type: "spawn", monster: "goblin-warrior", at: { q: 3, r: 0 }, name: "Bait" }, DM));
  for (const e of Object.values(s.entities)) { e.hp = e.maxHp = 900; bonus(e, -50); }
  bonus(s.entities.wizard, 50);
  return s;
}
const storm = (where) => field("storm-of-vengeance", 9, where);
const quake = (where) => field("earthquake", 8, where);
const castStorm = (s) => ok(apply(s, { type: "cast", actor: "wizard", spell: "storm-of-vengeance", slot: 9, hex: { q: 0, r: 0 } }, DM));
const castQuake = (s) => ok(apply(s, { type: "cast", actor: "wizard", spell: "earthquake", slot: 8, hex: { q: 0, r: 0 } }, DM));
const fxOf = (s, spell) => s.effects.find((x) => x.spell === spell);
const dmg = (ev, id) => ev.filter((e) => e.type === "damage" && e.target === id);
const zoneAt = (ev, id) => ev.filter((e) => e.type === "zone" && e.id === id);
const baitId = (s) => Object.values(s.entities).find((e) => e.name === "Bait").id;

// The turns of the storm, as the caster's turn starts come: [{ turn, events }] where `turn` is the zone's own count when the events were made. The cast's own call holds turn 2 when the fight it starts
// opens on the caster (the first turn start after the cast); each later one is a call to endTurn that ended on the caster's turn.
function stormTurns(s, last = 99) {
  const turns = [], r0 = castStorm(s), fx = fxOf(s, "storm-of-vengeance");
  if (fx.zone.turn > 1) turns.push({ turn: fx.zone.turn, events: r0.events });
  else assert.fail("the cast's fight did not open on the caster");
  for (let i = 0; i < 200 && fxOf(s, "storm-of-vengeance") && turns.at(-1).turn < last; i++) {
    const r = ok(apply(s, { type: "endTurn", actor: current(s) }, DM)), z = fxOf(s, "storm-of-vengeance")?.zone;
    if (z && z.turn > turns.at(-1).turn) turns.push({ turn: z.turn, events: r.events });
  }
  return turns;
}

test("both spells carry the new vocabulary, are still assist, lint clean and read back in plain words", () => {
  const e = SPELLS.earthquake.def, v = SPELLS["storm-of-vengeance"].def;
  for (const d of [e, v]) { assert.equal(d.tier, "assist"); assert.deepEqual(lint(d), []); assert.equal(readEntry("spells", d, {}).problems?.length ?? 0, 0); }
  assert.deepEqual(e.zone.on, ["casterTurnEnd"]); assert.equal(e.zone.atCast, true);
  assert.deepEqual(v.zone.on, ["casterTurnStart"]);
  assert.deepEqual(v.zone.phases.map((p) => [p.from, p.to ?? p.from]), [[2, 2], [3, 3], [4, 4], [5, 10]]);
  const said = readEntry("spells", v, {}).lines.join("\n");
  assert.match(said, /start of each of the caster's turns/); assert.match(said, /turns 5 to 10/); assert.match(said, /Heavily Obscured/); assert.match(said, /turn 1/);
  assert.match(readEntry("spells", e, {}).lines.join("\n"), /end of each of the caster's turns/);
  assert.match(v.text, /turn 3|six lightning bolts/); assert.match(e.text, /end of each of the caster's turns/);
});

test("the lint is as tight as its neighbours: phases are in order, whole, inside turns 2 to 10, and need the caster-turn start alone", () => {
  const base = structuredClone(SPELLS["storm-of-vengeance"].def), q = structuredClone(SPELLS.earthquake.def);
  const bad = (d, f) => { const x = structuredClone(d); f(x); return lint(x).join("|"); };
  assert.match(bad(base, (d) => { d.zone.phases[1].from = 2; }), /do not overlap|phases are in order/);
  assert.match(bad(base, (d) => { d.zone.phases[0].from = 1; }), /turns 2 to 10/);
  assert.match(bad(base, (d) => { d.zone.phases[3].to = 11; }), /turns 2 to 10/);
  assert.match(bad(base, (d) => { d.zone.phases[3].to = 4; }), /turns 2 to 10/);
  assert.match(bad(base, (d) => { d.zone.phases[0].from = 2.5; }), /turns 2 to 10/);
  assert.match(bad(base, (d) => { d.zone.phases[0].far = 1; }), /not something a phase has/);
  assert.match(bad(base, (d) => { d.zone.phases[2] = { from: 4 }; }), /does nothing/);
  assert.match(bad(base, (d) => { d.zone.phases[3].terrain = { difficult: false }; }), /terrain/);
  assert.match(bad(base, (d) => { d.zone.phases[3].terrain = { silence: true }; }), /terrain/);
  assert.match(bad(base, (d) => { d.zone.phases[0].effects = [{ manual: "x" }]; }), /no `manual` step/);
  assert.match(bad(base, (d) => { d.zone.phases[0].manual = ""; }), /text for the DM/);
  assert.match(bad(base, (d) => { d.zone.on = ["casterTurnStart", "casterTurnEnd"]; }), /phases/);
  assert.match(bad(base, (d) => { d.zone.on = ["enter"]; }), /phases/);
  assert.match(bad(base, (d) => { d.zone.effects = [{ damage: "1d6", type: "cold" }]; }), /phases/);
  assert.match(bad(base, (d) => { d.zone.phases = []; }), /phases/);
  assert.match(bad(base, (d) => { d.terrain = { difficult: true }; }), /terrain/);
  assert.match(bad(q, (d) => { d.zone.on = ["casterTurnEnd", "enter"]; }), /zone.on/);
  assert.match(bad(q, (d) => { d.zone.on = ["casterTurnEnd", "casterTurnEnd"]; }), /zone.on/);
  assert.match(bad(q, (d) => { d.zone.on = ["casterTurnMiddle"]; }), /zone.on/);
  assert.match(bad(q, (d) => { d.zone.once = "turn"; }), /zone.on/);
  assert.match(bad(q, (d) => { d.zone.phases = [{ from: 2, effects: [{ damage: "1d6", type: "cold" }] }]; }), /phases/);
  assert.match(bad(q, (d) => { d.zone.effects.push({ manual: "said once per creature" }); }), /no `manual` step/);
  assert.match(bad(q, (d) => { d.zone.effects[0].onFail.push({ manual: "x" }); }), /no `manual` step/);
  assert.equal(bad(q, () => {}), "");
});

test("Storm of Vengeance: each phase goes off at the right caster turn and only then, on creatures in the cloud alone", () => {
  const s = storm();
  const hp0 = Object.fromEntries(Object.values(s.entities).map((e) => [e.id, e.hp]));
  const turns = stormTurns(s);
  const by = Object.fromEntries(turns.map((t) => [t.turn, t.events]));
  assert.deepEqual(turns.map((t) => t.turn), [2, 3, 4, 5, 6, 7, 8, 9, 10, 11], "the cast was before the fight: its first round is turn 2, so the tenth round's start is the count of 11, which no phase holds");
  assert.equal(dmg(by[11], "fighter").length, 0, "no phase holds turn 11");
  const sides = (ev, id) => dmg(ev, id).filter((d) => d.dtype !== "thunder").map((d) => [d.dice.length, d.dtype]);      // (the cast's own thunder is in turn 2's call)
  assert.deepEqual(sides(by[2], "fighter"), [[4, "acid"]], "turn 2: 4d6 acid");
  assert.deepEqual(sides(by[3], "fighter"), [], "turn 3: no damage from the engine: the bolts are the DM's");
  assert.deepEqual(sides(by[4], "fighter"), [[2, "bludgeoning"]], "turn 4: hail 2d6");
  for (let t = 5; t <= 10; t++) assert.deepEqual(sides(by[t], "fighter"), [[1, "cold"]], `turn ${t}: 1d6 cold`);
  for (const t of turns) { assert.equal(dmg(t.events, "cleric").length, 0, `the cleric, 350 feet away, is not under the cloud on turn ${t.turn}`); assert.equal(zoneAt(t.events, "cleric").length, 0); }
  assert.equal(s.entities.cleric.hp, hp0.cleric);
  // Only the caster's turn starts, and once each: the other creatures' turns did not set it off.
  for (const t of turns) assert.equal(zoneAt(t.events, "fighter").length, [3, 11].includes(t.turn) ? 0 : 1, `one go on the fighter, turn ${t.turn}`);
  // Everyone under the cloud has the one roll (SRD: damage against several targets is rolled once).
  for (const t of [2, 4, 7]) { const a = dmg(by[t], "fighter")[0], b = dmg(by[t], "rogue")[0], c = dmg(by[t], baitId(s))[0]; assert.equal(a.rolled, b.rolled); assert.equal(a.rolled, c.rolled); }
  // The caster is under its own cloud too (it takes the damage like any creature there).
  assert.equal(dmg(by[4], "wizard").length, 1);
  assert.equal(fxOf(s, "storm-of-vengeance"), undefined, "the spell ended after its ten rounds, so nothing fires after");
});

test("turn 3's bolts are a manual hand-off, said once, to the table when the caster is the party's", () => {
  const s = storm();
  const turns = stormTurns(s, 3);
  const man = turns.at(-1).events.filter((e) => e.type === "manual");
  assert.equal(turns.at(-1).turn, 3);
  assert.equal(man.length, 1, "said once, not once for each creature");
  assert.match(man[0].text, /six bolts of lightning/); assert.match(man[0].text, /10d6 Lightning/); assert.match(man[0].text, /Dexterity saving throw/);
  assert.equal(man[0].partial, undefined, "the engine did none of it: it is the spell's effect, handed over");
  assert.equal(turns.at(-1).events.some((e) => e.type === "damage"), false);
});

test("the terrain appears at turn 5, not before, covers the cloud, and is gone with the spell (after its ten rounds, and when Concentration breaks)", () => {
  const s = storm();
  const inside = { q: 5, r: 5, z: 0 }, outside = { q: 70, r: 0, z: 0 };
  const turns = stormTurns(s, 4);
  assert.equal(fxOf(s, "storm-of-vengeance").terrain, undefined, "nothing through turn 4");
  assert.equal(difficultAt(s, inside, s.entities.fighter), false); assert.equal(obscuredAt(s, inside), null);
  for (const t of turns) assert.equal(t.events.some((e) => e.type === "manual" && /the area is .* until the spell ends/.test(e.text)), false);
  while (fxOf(s, "storm-of-vengeance").zone.turn < 5) ok(apply(s, { type: "endTurn", actor: current(s) }, DM));
  const fx = fxOf(s, "storm-of-vengeance");
  assert.equal(fx.zone.turn, 5);
  assert.deepEqual([fx.terrain.difficult, fx.terrain.obscured], [true, "heavy"]);
  assert.equal(difficultAt(s, inside, s.entities.fighter), true); assert.equal(obscuredAt(s, inside), "heavy");
  assert.equal(difficultAt(s, outside, s.entities.fighter), false, "the cloud's own area, no further"); assert.equal(obscuredAt(s, outside), null);
  // Concentration breaks: the effect, its zone and its terrain go together.
  ok(apply(s, { type: "endEffect", actor: "wizard", effect: fx.id }, DM));
  assert.equal(fxOf(s, "storm-of-vengeance"), undefined);
  assert.equal(difficultAt(s, inside, s.entities.fighter), false); assert.equal(obscuredAt(s, inside), null);
  // And at the end of ten rounds.
  const t = storm(); stormTurns(t);
  assert.equal(fxOf(t, "storm-of-vengeance"), undefined); assert.equal(difficultAt(t, inside, t.entities.fighter), false); assert.equal(obscuredAt(t, inside), null);
});

test("nothing goes off or is counted out of a fight; a dead caster or one without the spell does nothing; another creature's turn does nothing", () => {
  const s = storm();
  castStorm(s);
  const fx = fxOf(s, "storm-of-vengeance"), turn = fx.zone.turn, enc = s.encounter;
  const w = s.entities.wizard, hp = s.entities.fighter.hp;
  delete s.encounter;
  const ev = [];
  HOOKS.drift(s, ev, w, "start"); HOOKS.drift(s, ev, w, "end");
  assert.deepEqual(ev, []); assert.equal(fx.zone.turn, turn, "no fight, no turns, no count");
  s.encounter = enc;
  HOOKS.drift(s, ev, s.entities.fighter, "start");
  assert.deepEqual(ev, [], "the fighter's turn is not the caster's"); assert.equal(fx.zone.turn, turn);
  w.dead = true; HOOKS.drift(s, ev, w, "start");
  assert.deepEqual(ev, [], "a dead caster has no turn"); assert.equal(s.entities.fighter.hp, hp);
});

test("a fight that begins after the cast: the first turn start of the caster is turn 2, and turn 1 is the cast's own", () => {
  const s = storm();
  castStorm(s);
  assert.equal(fxOf(s, "storm-of-vengeance").zone.turn, 2);
  assert.equal(fxOf(s, "storm-of-vengeance").phases, undefined);
});

test("Earthquake: the save, Prone and the broken Concentration go off on every creature in the area at the end of each of the caster's turns", () => {
  const s = quake();
  const r0 = castQuake(s);
  assert.ok(r0.events.some((e) => e.type === "save" && e.id === "fighter"), "the opening save at the cast, as before");
  assert.equal(zoneAt(r0.events, "fighter").length, 0, "the opening is the cast's, not the zone's");
  assert.deepEqual(s.entities.fighter.cond.prone ? ["prone"] : [], ["prone"]);
  assert.deepEqual(fxOf(s, "earthquake").zone.on, ["casterTurnEnd"]);
  let ends = 0;
  for (let round = 0; round < 3; round++) {
    // The others play on until the caster ends its turn: the save is made then and not before.
    while (current(s) !== "wizard") { const r = ok(apply(s, { type: "endTurn", actor: current(s) }, DM)); assert.equal(r.events.some((e) => e.type === "zone"), false, "another creature's turn end does nothing"); }
    if (round === 1) startEffect(s, { name: "Bless", spell: "bless", source: "rogue", conc: true, duration: "1 minute", level: 1 });      // the rogue concentrates on something: the tremor breaks it
    const r = ok(apply(s, { type: "endTurn", actor: "wizard" }, DM));
    ends++;
    for (const id of ["fighter", "rogue", baitId(s)]) { assert.equal(zoneAt(r.events, id).length, 1, `${id} is in the circle`); assert.ok(r.events.some((e) => e.type === "save" && e.id === id && e.abil === "dex" && e.success === false)); }
    assert.ok(s.entities.fighter.cond.prone, "Prone, held by the spell (the next creature in order stands on its own turn, which this call also started)");
    if (round > 0) assert.ok(r.events.some((e) => e.type === "cond" && e.id === "fighter" && e.cond === "prone"), "it stood on its own turn, and the tremor knocked it down again");
    if (round === 1) assert.ok(!s.effects.some((x) => x.spell === "bless"), "the rogue failed and lost Concentration: its spell ended");
    assert.equal(zoneAt(r.events, "cleric").length, 0, "the cleric is 350 feet away");
    assert.ok(r.events.some((e) => e.type === "save" && e.id === "wizard" && e.success === true), "the caster is in the circle too, and passes");
    assert.ok(fxOf(s, "earthquake"));
  }
  assert.equal(ends, 3);
});

test("Earthquake: a caster that fails its own turn-end save loses Concentration and the spell ends, terrain with it", () => {
  const s = quake();
  castQuake(s);
  const inside = { q: 4, r: 4, z: 0 };
  assert.equal(difficultAt(s, inside, s.entities.fighter), true);
  bonus(s.entities.wizard, -50);
  while (current(s) !== "wizard") ok(apply(s, { type: "endTurn", actor: current(s) }, DM));
  const r = ok(apply(s, { type: "endTurn", actor: "wizard" }, DM));
  assert.ok(r.events.some((e) => e.type === "save" && e.id === "wizard" && e.success === false));
  assert.equal(fxOf(s, "earthquake"), undefined, "its Concentration broke");
  assert.equal(difficultAt(s, inside, s.entities.fighter), false);
});

test("Earthquake: a creature the circle does not hold (a different height) is not made to save, and the spell's own text says what is the DM's", () => {
  const s = quake();
  castQuake(s);
  s.entities.rogue.pos = { ...s.entities.rogue.pos, z: 60 };      // high above the 5-foot-high stand-in for "on the ground"
  while (current(s) !== "wizard") ok(apply(s, { type: "endTurn", actor: current(s) }, DM));
  const r = ok(apply(s, { type: "endTurn", actor: "wizard" }, DM));
  assert.equal(zoneAt(r.events, "rogue").length, 0);
  assert.equal(zoneAt(r.events, "fighter").length, 1);
  assert.match(SPELLS.earthquake.def.effects.find((x) => x.manual).manual, /fissures/);
  assert.match(SPELLS.earthquake.def.effects.find((x) => x.manual).manual, /structures/);
});

// A creature the party does not know of, standing in the storm, changes nothing a player is sent: two games alike but for whether a DM-hidden foe stands in the cloud or is merged with stone (in no zone) (put there after the cast, so that the cast's own
// saves, which would roll for it, do not move the dice) are played through the caster's turns, and what the party's player is sent (the events of the turns' damage and saves, the zone, the effect, the terrain's sight) is
// the same bytes. A control: the same worlds as told to the DM differ. (The server's own paired-world `twin()` is the stronger check; `packages/server/test` is not this change's to edit.)
import { view, viewEvents } from "../src/view.js";
test("a hidden creature inside the storm is not told to the party: the same events and view whether it stands in the cloud or is in no zone", () => {
  const PLAYER = { role: "player", userId: "pat" };
  const run = (withGhost) => {
    const s = storm();
    const sent = [];
    const note = (events) => sent.push(...viewEvents(events.filter((e) => ["damage", "zone", "manual", "save", "effectStart", "effectEnd", "cond", "concentration"].includes(e.type)), s, PLAYER).map((e) => JSON.stringify(e)));
    // Both worlds have the hidden foe from the start, beyond the cloud (so it rolls nothing at the cast); in one it is then put inside the storm.
    const ghost = ok(apply(s, { type: "spawn", monster: "goblin-warrior", at: { q: 80, r: 0 }, name: "Ghost" }, DM)).events[0].id;
    Object.assign(s.entities[ghost], { hp: 900, maxHp: 900, hidden: true }); bonus(s.entities[ghost], -50);
    note(castStorm(s).events);
    ok(apply(s, { type: "place", actor: ghost, to: { q: 6, r: 0 } }, DM));
    s.entities[ghost].hidden = true;      // (a DM placing a creature shows it)
    if (!withGhost) s.entities[ghost].melded = true;      // the other world: the same creature, hidden the same, but merged with stone: in no zone
    for (let i = 0; i < 60 && fxOf(s, "storm-of-vengeance")?.zone.turn < 8; i++) {
      const who = current(s);
      note(ok(apply(s, { type: "endTurn", actor: who }, DM)).events);
    }
    const v = view(s, PLAYER);
    return { sent, effects: JSON.stringify(v.effects), entities: Object.keys(v.entities).sort().join(), ghost: s.entities[ghost], gid: ghost, fx: fxOf(s, "storm-of-vengeance") };
  };
  const a = run(false), b = run(true);
  assert.ok(b.ghost.hp < 900, "the hidden creature was in the cloud and took the damage (the case happened)");
  assert.ok(b.fx.terrain && a.fx.terrain, "the terrain is up in both");
  assert.ok(!b.sent.join("").includes(`"${b.gid}"`), "the hidden creature is named in nothing the party is sent");
  assert.deepEqual(b.sent, a.sent, "the party is sent the same events");
  assert.equal(b.effects, a.effects, "and the same effects, the zone and its terrain");
  assert.equal(b.entities, a.entities);
});
