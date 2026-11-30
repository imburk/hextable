// A cast that only opens its later action (`again.open`) and a zone spell's later action (`again.move`)
// (docs/specs/rules-expansion.md, "A spell's later action (`again`)", the #1017 amendment; DEBT W87 (4)).
import assert from "node:assert/strict";
import { test } from "node:test";
import { lintEntry } from "../src/content/schema.js";
import { SPELLS } from "../src/content/index.js";
import { loadPack, overlayOf, using } from "../src/content/registry.js";
import { readEntry } from "../src/content/reader.js";
import { apply, current } from "../src/engine.js";
import { newGame } from "../src/scenario.js";

const SRC = "homebrew:againopen";
// "Until the spell ends, you can take a Bonus Action on each of your turns to restore 2d6 Hit Points to one creature within 30 feet."
const aura = (over = {}) => ({
  id: "hb-againopen-aura", name: "Mending Aura", source: SRC, level: 3, school: "abjuration", classes: ["cleric"], time: "action", range: 30,
  components: ["v"], duration: "1 minute", concentration: true, ritual: false, target: { creature: { count: 1 } },
  effects: [{ heal: "2d6" }], higher: { slot: { heal: "1d6" } }, again: { time: "bonus", open: true },
  tier: "auto", checked: false, text: "An aura of mending: a Bonus Action heals one creature in it.", ...over,
});
// The same shape that harms: the cast must start no fight and hurt nobody.
const sting = (over = {}) => aura({ id: "hb-againopen-sting", name: "Stinging Aura", effects: [{ save: "con", half: true, onFail: [{ damage: "2d6", type: "necrotic" }] }], higher: undefined, text: "An aura that stings: a Bonus Action hurts one creature in it.", ...over });
const beam = (over = {}) => ({
  id: "hb-againopen-beam", name: "Pale Beam", source: SRC, level: 2, school: "evocation", classes: ["druid"], time: "action", range: 120,
  components: ["v", "s"], duration: "1 minute", concentration: true, ritual: false, target: { area: { shape: "cylinder", size: 5, height: 40 } },
  zone: { on: ["enter", "turnEnd"], once: "turn", atCast: true }, effects: [{ save: "con", half: true, onFail: [{ damage: "2d10", type: "radiant" }] }],
  again: { time: "action", move: 60 }, tier: "auto", checked: false, text: "A beam that can be moved.", ...over,
});
const problems = (e) => lintEntry("spells", e, { strict: true, pack: "againopen" });
const clean = (e) => { const x = structuredClone(e); for (const k of Object.keys(x)) if (x[k] === undefined) delete x[k]; return x; };

test("lint: `open` is true, on a spell whose cast makes nothing itself; never with `aim: \"same\"`", () => {
  const ok = (e) => assert.deepEqual(problems(clean(e)), []);
  const bad = (e, re) => assert.match(JSON.stringify(problems(clean(e))), re);
  ok(aura());
  ok(sting());
  ok(aura({ target: { area: { shape: "sphere", size: 10 } } }));
  ok(aura({ range: "self", target: { self: true }, effects: [{ tempHp: "1d8" }], higher: undefined }));
  bad(aura({ again: { time: "bonus", open: false } }), /again\.open/);
  bad(aura({ again: { time: "bonus", open: "yes" } }), /again\.open/);
  bad(aura({ again: { time: "bonus", open: true, aim: "same" } }), /catches no creature/);
  bad(aura({ again: { time: "bonus", open: true, move: 30 } }), /again\.move/);
  bad(aura({ duration: "instant", concentration: false }), /duration/);
  bad(aura({ effects: [{ manual: "The DM heals." }], higher: undefined, tier: "manual" }), /working step/);
  bad(aura({ choice: { of: "damageType" } }), /choice/);
  bad(aura({ range: "self", target: { self: true }, higher: undefined, effects: [{ teleport: 30 }] }), /teleport/);
});

test("lint: `again` on a zone spell is { time, move }, for an area laid out at a point; nothing else beside a zone", () => {
  const ok = (e) => assert.deepEqual(problems(clean(e)), []);
  const bad = (e, re) => assert.match(JSON.stringify(problems(clean(e))), re);
  ok(beam());
  ok(beam({ again: { time: "bonus", move: 30 }, target: { area: { shape: "sphere", size: 10 } } }));
  bad(beam({ again: { time: "action" } }), /moves the area/);
  bad(beam({ again: { time: "action", aim: "new" } }), /moves the area/);
  bad(beam({ again: { time: "action", move: 60, aim: "new" } }), /no `aim`/);
  bad(beam({ again: { time: "action", move: 60, open: true } }), /no `aim` and no `open`/);
  bad(beam({ again: { time: "action", move: 7 } }), /multiple of 5/);
  bad(beam({ again: { time: "action", move: 125 } }), /5 to 120/);
  bad(beam({ range: "self", target: { area: { shape: "emanation", size: 10 } }, zone: { on: ["turnStart"] } }), /laid out at a point/);
  bad(beam({ target: { area: { shape: "sphere", size: 5 } }, zone: { on: ["turnEnd"], move: 30 } }), /not both/);
  bad(beam({ zone: undefined }), /spell with a `zone`/);
});

test("the SRD: Moonbeam's later action moves the column 60 feet; the reader says both shapes", () => {
  assert.deepEqual(SPELLS.moonbeam.def.again, { time: "action", move: 60 });
  assert.equal(SPELLS.moonbeam.def.tier, "assist");
  assert.doesNotMatch(SPELLS.moonbeam.def.text, /DM moves it/);
  const read = (e) => readEntry("spells", clean(e)).lines.join("\n");
  assert.match(read(beam()), /move the area up to 60 feet/);
  assert.match(read(aura()), /Casting it does none of this: the cast only starts the spell/);
  assert.match(read(aura()), /as a Bonus Action/);
});

// ---------- through apply() ----------
const DM = { role: "dm", userId: "dm" }, PAT = { role: "player", userId: "pat" }, BEN = { role: "player", userId: "ben" };
const ok = (r) => { assert.ok(r.ok, r.error); return r; };
const bad = (r, re) => { assert.equal(r.ok, false, "should be refused"); assert.match(r.error, re); };
const PACK = { format: "hextable-pack", v: 1, pack: { id: "againopen", name: "againopen", version: 1, license: "CC0, by the author", attribution: "Written for a test." }, spells: [aura(), sting(), beam()].map(clean) };
const withPack = (fn) => { const loaded = loadPack(PACK); assert.ok(loaded.ok, JSON.stringify(loaded.problems)); return using(overlayOf([loaded.pack]), fn); };
function field(seed = 5) {
  const s = newGame(seed);
  for (const id of Object.keys(s.entities)) if (s.entities[id].side !== "party") delete s.entities[id];
  for (const k of Object.keys(s.map.levels[0].tiles)) s.map.levels[0].tiles[k] = { t: "grass" };
  s.settings.autoEngage = false;
  for (const [id, q, r] of [["wizard", 0, 0], ["fighter", -2, 0], ["rogue", -9, 0], ["cleric", -1, 1]]) ok(apply(s, { type: "place", actor: id, to: { q, r } }, DM));
  const slots = { 1: 4, 2: 3, 3: 3, 4: 3, 5: 2 };
  Object.assign(s.entities.wizard, { slots: { ...slots }, slotsMax: { ...slots }, owner: "pat" });
  s.entities.wizard.spells.push("hb-againopen-aura", "hb-againopen-sting", "hb-againopen-beam", "moonbeam");
  for (const e of Object.values(s.entities)) { e.maxHp = 300; e.hp = 200; }
  return s;
}
const spawn = (s, monster, q, r, extra = {}) => { const e = s.entities[ok(apply(s, { type: "spawn", monster, at: { q, r }, ...extra }, DM)).events[0].id]; e.hp = e.maxHp = 300; e.abil.dex = 1; e.abil.con = 1; return e; };
const fight = (s) => ok(apply(s, { type: "startEncounter", center: { q: 0, r: 0 }, radius: 14 }, DM));
const turnOf = (s, id) => { for (let i = 0; i < 40 && current(s) !== id; i++) ok(apply(s, { type: "endTurn", actor: current(s) }, DM)); assert.equal(current(s), id); };
const later = (s, id) => { ok(apply(s, { type: "endTurn", actor: current(s) }, DM)); turnOf(s, id); };
const fxOf = (s, name) => s.effects.find((x) => x.name === name);
const of = (events, type) => events.filter((e) => e.type === type);

test("an open cast: paid for and concentrated on, and it heals nobody; the Bonus Action does, that turn and the next", () => withPack(() => {
  const s = field(); spawn(s, "goblin-warrior", 9, 0);
  fight(s); turnOf(s, "wizard");
  const w = s.entities.wizard, f = s.entities.fighter, slots = { ...w.slots };
  const r = ok(apply(s, { type: "cast", actor: "wizard", spell: "hb-againopen-aura" }, PAT));
  assert.equal(w.slots[3], slots[3] - 1, "the slot is spent");
  assert.equal(s.encounter.budget.action, 0, "the action is spent");
  const c = of(r.events, "cast")[0];
  assert.deepEqual([c.targets, c.hexes], [[], null], "it names nothing");
  assert.equal(of(r.events, "heal").length, 0, "the cast heals nobody");
  for (const e of Object.values(s.entities)) if (e.side === "party") assert.equal(e.hp, 200);
  const fx = fxOf(s, "Mending Aura");
  assert.ok(fx && fx.source === "wizard" && fx.conc === true);
  assert.deepEqual(fx.aimed, ["wizard"], "the spell is on its caster");
  assert.equal(w.concentrating ?? fx.id, fx.id);
  // The Bonus Action on the same turn: "on each of your turns".
  const before = JSON.stringify(s);
  bad(apply(s, { type: "again", actor: "wizard", effect: fx.id }, PAT), /target|creature|Pick|Name/i);
  bad(apply(s, { type: "again", actor: "wizard", effect: fx.id, target: "rogue" }, PAT), /away|reach|range/i);      // 30 feet
  assert.equal(JSON.stringify(s), before, "a refused action changes nothing");
  const a1 = ok(apply(s, { type: "again", actor: "wizard", effect: fx.id, target: "fighter" }, PAT));
  const h1 = of(a1.events, "heal");
  assert.ok(h1.length === 1 && h1[0].target === "fighter" && h1[0].amount >= 2 && h1[0].amount <= 12, "2d6");
  assert.equal(f.hp, 200 + h1[0].amount);
  assert.equal(of(a1.events, "cast").length, 0, "not a casting");
  assert.equal(w.slots[3], slots[3] - 1, "no slot");
  assert.equal(s.encounter.budget.bonus, 0);
  bad(apply(s, { type: "again", actor: "wizard", effect: fx.id, target: "fighter" }, PAT), /Bonus Action/i);
  later(s, "wizard");
  const a2 = ok(apply(s, { type: "again", actor: "wizard", effect: fx.id, target: "cleric" }, PAT));
  assert.equal(of(a2.events, "heal")[0].target, "cleric");
  assert.equal(s.encounter.budget.action, 1, "the action is still there");
  // The spell ends: so does the action.
  ok(apply(s, { type: "endEffect", effect: fx.id }, DM));
  later(s, "wizard");
  bad(apply(s, { type: "again", actor: "wizard", effect: fx.id, target: "cleric" }, PAT), /No such effect/);
}));

test("an open cast does not read its aim: a target sent with it is neither needed nor refused, and nothing is done to it", () => withPack(() => {
  // (A creature id a player sends must still be one the party knows of: apply()'s own rule for every action, answered before any handler. The DM's is not held to it.)
  for (const [who, aim] of [[PAT, { target: "fighter" }], [PAT, { targets: ["fighter", "cleric"] }], [DM, { target: "nobody-of-that-id" }], [PAT, { hex: { q: 99, r: 99 } }], [PAT, { target: "rogue" }], [PAT, { toward: { q: 1, r: 0 } }]]) {
    const s = field(); spawn(s, "goblin-warrior", 9, 0);
    fight(s); turnOf(s, "wizard");
    const r = ok(apply(s, { type: "cast", actor: "wizard", spell: "hb-againopen-aura", ...aim }, who));
    assert.deepEqual(of(r.events, "cast")[0].targets, [], JSON.stringify(aim));
    assert.equal(of(r.events, "heal").length, 0);
    assert.ok(fxOf(s, "Mending Aura"));
  }
}));

test("an open cast at a higher level: the later action heals at that level", () => withPack(() => {
  const s = field(); spawn(s, "goblin-warrior", 9, 0);
  fight(s); turnOf(s, "wizard");
  ok(apply(s, { type: "cast", actor: "wizard", spell: "hb-againopen-aura", slot: 5 }, PAT));
  const fx = fxOf(s, "Mending Aura");
  assert.equal(fx.level, 5);
  const r = ok(apply(s, { type: "again", actor: "wizard", effect: fx.id, target: "fighter" }, PAT));
  assert.equal(of(r.events, "heal")[0].dice.length, 4, "2d6 and 1d6 for each level above 3");
}));

test("a harmful open spell: the cast starts no fight and hurts nobody; its later action at a foe outside a fight starts one, as a cast would", () => withPack(() => {
  const s = field(), g = spawn(s, "goblin-warrior", 4, 0);
  const r = ok(apply(s, { type: "cast", actor: "wizard", spell: "hb-againopen-sting", target: g.id }, PAT));
  assert.equal(s.encounter, null, "no fight");
  assert.equal(of(r.events, "save").length + of(r.events, "damage").length, 0);
  assert.equal(of(r.events, "revealed").length, 0);
  assert.equal(g.hp, 300);
  const fx = fxOf(s, "Stinging Aura");
  assert.ok(fx);
  ok(apply(s, { type: "again", actor: "wizard", effect: fx.id, target: g.id }, PAT));
  assert.ok(s.encounter, "the fight starts");
  assert.equal(g.hp, 300, "and the action is not taken");
  turnOf(s, "wizard");
  const a = ok(apply(s, { type: "again", actor: "wizard", effect: fx.id, target: g.id }, PAT));
  assert.equal(of(a.events, "save").filter((e) => e.id === g.id).length, 1);
  assert.ok(g.hp < 300);
}));

// ---------- a zone's later action ----------
for (const spell of ["moonbeam", "hb-againopen-beam"]) test(`${spell}: a later Magic action moves the column up to 60 feet; a creature it moves onto saves, one left behind does not`, () => withPack(() => {
  const name = SPELLS[spell].name;
  const s = field(), a = spawn(s, "goblin-warrior", 6, 0), b = spawn(s, "goblin-warrior", 12, 0), far = spawn(s, "goblin-warrior", 6, 4);
  fight(s); turnOf(s, "wizard");
  const c = ok(apply(s, { type: "cast", actor: "wizard", spell, hex: { q: 6, r: 0 } }, PAT));
  assert.equal(of(c.events, "save").filter((e) => e.id === a.id).length, 1, "caught as it appears");
  const fx = fxOf(s, name), slots = { ...s.entities.wizard.slots };
  assert.deepEqual([fx.zone.origin.q, fx.zone.origin.r], [6, 0]);
  bad(apply(s, { type: "again", actor: "wizard", effect: fx.id, hex: { q: 12, r: 0 } }, PAT), /already used an action/);
  later(s, "wizard");
  const before = JSON.stringify(s);
  bad(apply(s, { type: "again", actor: "wizard", effect: fx.id }, PAT), /Pick where/);
  bad(apply(s, { type: "again", actor: "wizard", effect: fx.id, hex: { q: 6, r: 0 } }, PAT), /there already/);
  bad(apply(s, { type: "again", actor: "wizard", effect: fx.id, hex: { q: 19, r: 0 } }, PAT), /65 ft.*moves 60 ft/);
  bad(apply(s, { type: "again", actor: "wizard", effect: fx.id, hex: { q: 12, r: 0 }, target: b.id }, PAT), /leave out "target"/);
  bad(apply(s, { type: "again", actor: "wizard", effect: fx.id, hex: { q: 12, r: 0 }, toward: { q: 13, r: 0 } }, PAT), /leave out "toward"/);
  bad(apply(s, { type: "again", actor: "fighter", effect: fx.id, hex: { q: 12, r: 0 } }, DM), /isn't/);
  assert.equal(JSON.stringify(s), before, "a refused action changes nothing");
  const hpA = a.hp, hpB = b.hp;
  const r = ok(apply(s, { type: "again", actor: "wizard", effect: fx.id, hex: { q: 12, r: 0 } }, PAT));
  assert.equal(s.encounter.budget.action, 0, "a Magic action");
  assert.deepEqual(s.entities.wizard.slots, slots, "no slot");
  assert.equal(of(r.events, "cast").length, 0, "not a casting");
  assert.equal(of(r.events, "act")[0].action, `again:${spell}`);
  const moved = of(r.events, "zoneMoved")[0];
  assert.deepEqual([moved.fx, moved.from, moved.to], [fx.id, { q: 6, r: 0 }, { q: 12, r: 0 }]);
  assert.deepEqual([fx.zone.origin.q, fx.zone.origin.r], [12, 0]);
  assert.ok(fx.zone.hexes.includes("12,0") && !fx.zone.hexes.includes("6,0"));
  assert.deepEqual(of(r.events, "zone").map((e) => [e.id, e.why]), [[b.id, "enter"]], "it goes off on the one it moved onto, as on one that entered");
  assert.equal(of(r.events, "save").filter((e) => e.id === b.id).length, 1);
  assert.ok(b.hp < hpB, "half on a success, so it is hurt either way");
  assert.equal(a.hp, hpA, "the one it left is not touched");
  assert.equal(far.hp, 300);
  assert.equal(s.effects.filter((x) => x.name === name).length, 1, "the same effect");
  // The zone works where it is now: the one inside saves at the end of its turn, the one left behind does not.
  turnOf(s, b.id);
  const e1 = ok(apply(s, { type: "endTurn", actor: b.id }, DM));
  assert.equal(of(e1.events, "zone").filter((e) => e.id === b.id && e.why === "turnEnd").length, 1);
  turnOf(s, a.id);
  const e2 = ok(apply(s, { type: "endTurn", actor: a.id }, DM));
  assert.equal(of(e2.events, "zone").filter((e) => e.id === a.id).length, 0);
}));

test("Moonbeam moved 5 feet: a creature that stays inside is not made to save again by the move; one newly inside is", () => {
  const s = field(), stay = spawn(s, "goblin-warrior", 7, 0), fresh = spawn(s, "goblin-warrior", 8, 0);
  fight(s); turnOf(s, "wizard");
  ok(apply(s, { type: "cast", actor: "wizard", spell: "moonbeam", hex: { q: 6, r: 0 } }, PAT));
  const fx = fxOf(s, "Moonbeam");
  later(s, "wizard");
  const r = ok(apply(s, { type: "again", actor: "wizard", effect: fx.id, hex: { q: 7, r: 0 } }, PAT));
  assert.deepEqual(of(r.events, "zone").map((e) => e.id), [fresh.id]);
  assert.equal(of(r.events, "save").filter((e) => e.id === stay.id).length, 0);
});

test("Moonbeam moved onto a creature the DM hid: it is found, as one caught when the spell is cast is, and it saves", () => {
  const s = field(); spawn(s, "goblin-warrior", 6, 0);
  const lurker = spawn(s, "goblin-warrior", 12, 0, { hidden: true });
  ok(apply(s, { type: "startEncounter", center: { q: 0, r: 0 }, radius: 8 }, DM)); turnOf(s, "wizard");      // the hidden one is outside the fight (a creature in a fight is seen)
  ok(apply(s, { type: "cast", actor: "wizard", spell: "moonbeam", hex: { q: 6, r: 0 } }, PAT));
  const fx = fxOf(s, "Moonbeam");
  later(s, "wizard");
  assert.equal(lurker.hidden, true);
  const r = ok(apply(s, { type: "again", actor: "wizard", effect: fx.id, hex: { q: 12, r: 0 } }, PAT));
  assert.ok(!lurker.hidden, "no longer hidden");
  assert.equal(of(r.events, "save").filter((e) => e.id === lurker.id).length, 1);
});

test("a zone's later action: only its caster's; outside a fight a move onto a known creature starts the fight and is not taken, and an empty point is free", () => {
  const s = field(), b = spawn(s, "goblin-warrior", 12, 0);
  s.entities.cleric.owner = "ben";
  fight(s); turnOf(s, "wizard");
  ok(apply(s, { type: "cast", actor: "wizard", spell: "moonbeam", hex: { q: 6, r: 0 } }, PAT));
  const fx = fxOf(s, "Moonbeam");
  later(s, "cleric");
  bad(apply(s, { type: "again", actor: "cleric", effect: fx.id, hex: { q: 12, r: 0 } }, BEN), /No such effect/);
  ok(apply(s, { type: "endEncounter" }, DM));
  assert.ok(fxOf(s, "Moonbeam"), "still running");
  // An empty point: free, no fight.
  const r0 = ok(apply(s, { type: "again", actor: "wizard", effect: fx.id, hex: { q: 9, r: 0 } }, PAT));
  assert.equal(s.encounter, null);
  assert.equal(of(r0.events, "zoneMoved").length, 1);
  // Onto a creature the party knows of: the fight starts and the area stays where it was, however often it is tried (no free sweep).
  const r = ok(apply(s, { type: "again", actor: "wizard", effect: fx.id, hex: { q: 12, r: 0 } }, PAT));
  assert.ok(s.encounter, "the fight starts");
  assert.equal(of(r.events, "zoneMoved").length + of(r.events, "zone").length + of(r.events, "save").length, 0, "and the action is not taken");
  assert.deepEqual([fx.zone.origin.q, fx.zone.origin.r], [9, 0]);
  assert.equal(b.hp, 300);
  turnOf(s, "wizard");
  const r2 = ok(apply(s, { type: "again", actor: "wizard", effect: fx.id, hex: { q: 12, r: 0 } }, PAT));
  assert.equal(of(r2.events, "zone").filter((e) => e.id === b.id).length, 1, "on its turn in the fight it is");
});

test("a player may move the area only where the party has seen; the DM anywhere", () => {
  const s = field(); spawn(s, "goblin-warrior", 3, 3);
  fight(s); turnOf(s, "wizard");
  ok(apply(s, { type: "cast", actor: "wizard", spell: "moonbeam", hex: { q: 6, r: 0 } }, PAT));
  const fx = fxOf(s, "Moonbeam");
  s.map.regions.push({ id: "r1", name: "Hid", level: s.map.levels[0].id, hexes: Object.keys(s.map.levels[0].tiles).filter((k) => Number(k.split(",")[0]) >= 10), revealed: false });
  later(s, "wizard");
  const before = JSON.stringify(s);
  bad(apply(s, { type: "again", actor: "wizard", effect: fx.id, hex: { q: 12, r: 0 } }, PAT), /place the party has seen/);
  bad(apply(s, { type: "again", actor: "wizard", effect: fx.id, hex: { q: 9, r: 0 } }, PAT), /place the party has seen/, "its edge would reach in");
  assert.equal(JSON.stringify(s), before);
  ok(apply(s, { type: "again", actor: "wizard", effect: fx.id, hex: { q: 12, r: 0 } }, DM));
});
