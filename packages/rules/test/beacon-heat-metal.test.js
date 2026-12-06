// #1367: Beacon of Hope on any number of creatures, with the healing they regain at its highest (`{ on: 'healing', op: 'max' }`), and Heat Metal's
// Disadvantage after a failed save, which the DM may end on the creature alone. Built to docs/specs/rules-expansion.md, "Build notes: Beacon of Hope
// and Heat Metal (#1367)". Every test goes through apply().
import assert from "node:assert/strict";
import { test } from "node:test";
import { SPELLS } from "../src/content/index.js";
import { lintEntry } from "../src/content/schema.js";
import { readEntry } from "../src/content/reader.js";
import { apply, current } from "../src/engine.js";
import { startEffect } from "../src/durations.js";
import { newMap } from "../src/map.js";
import { newGame } from "../src/scenario.js";

const DM = { role: "dm", userId: "dm" };
const PAT = { role: "player", userId: "pat" };
const ok = (r) => { assert.ok(r.ok, r.error); return r; };
const no = (r, re) => { assert.equal(r.ok, false, "was refused"); if (re) assert.match(r.error, re); return r; };
const json = (x) => JSON.stringify(x);
const live = (s, spell) => s.effects.find((fx) => fx.spell === spell);

function field(grid) {
  const tiles = {};
  for (let q = -10; q <= 14; q++) for (let r = -10; r <= 10; r++) tiles[`${q},${r}`] = { t: "grass" };
  return newMap({ id: "field", name: "Field", ...(grid ? { grid } : {}), starts: [{ q: 0, r: 0 }], levels: [{ id: "g", name: "G", z: 0, tiles }] });
}
const put = (s, id, q, r) => { s.entities[id].pos = { q, r, z: 0 }; };
const turnOf = (s, id) => { for (let i = 0; i < 40 && current(s) !== id; i++) ok(apply(s, { type: "endTurn", actor: current(s) }, DM)); assert.equal(current(s), id); };
// The valley's party on open grass (hexes, or squares with `grid`): the cleric at the origin with Beacon of Hope and Bless, the others beside it, and one goblin far off.
// Pat owns the cleric and the fighter. Everyone has 100 Hit Points and is hurt to 10, so that no healing is cut short by the maximum.
function table(grid, seed = 5) {
  const s = newGame(seed);
  for (const id of Object.keys(s.entities)) if (s.entities[id].side !== "party") delete s.entities[id];
  ok(apply(s, { type: "loadMap", map: field(grid) }, DM));
  s.settings.autoEngage = false;
  for (const e of Object.values(s.entities)) Object.assign(e, { hp: 10, maxHp: 100 });
  put(s, "cleric", 0, 0); put(s, "fighter", 1, 0); put(s, "rogue", 0, 1); put(s, "wizard", -1, 0);
  Object.assign(s.entities.cleric, { owner: "pat", ownerName: "Pat", slots: { 1: 4, 2: 3, 3: 3 }, slotsMax: { 1: 4, 2: 3, 3: 3 } });
  Object.assign(s.entities.fighter, { owner: "pat", ownerName: "Pat" });
  s.entities.cleric.spells.push("beacon-of-hope", "bless");
  const gid = ok(apply(s, { type: "spawn", monster: "goblin-warrior", at: { q: 12, r: 0 } }, DM)).events.find((e) => e.type === "spawned").id;
  return { s, gid };
}
const beacon = (s, targets = ["cleric", "fighter", "rogue"]) => ok(apply(s, { type: "cast", actor: "cleric", spell: "beacon-of-hope", slot: 3, targets }, DM));
const wisSaves = (s) => {
  const r = ok(apply(s, { type: "save", who: ["cleric", "fighter", "rogue", "wizard"], ability: "wis", dc: 10 }, DM));
  return Object.fromEntries(r.events.filter((e) => e.type === "save").map((e) => [e.id, e.mode ?? "normal"]));
};
const healOf = (r, id) => r.events.find((e) => e.type === "heal" && e.target === id);

test("the entries: Beacon of Hope is auto, aimed at up to 20 creatures, with healing at its highest; Heat Metal gives the Disadvantage on a failed save too", () => {
  const b = SPELLS["beacon-of-hope"].def, h = SPELLS["heat-metal"].def;
  assert.deepEqual(lintEntry("spells", b, { strict: false }), []);
  assert.deepEqual(lintEntry("spells", h, { strict: false }), []);
  assert.equal(b.tier, "auto");
  assert.deepEqual(b.target, { creature: { count: 20 } }, "Animal Shapes' shape for the SRD's \"any number\"");
  assert.ok(b.effects.some((st) => st.modifier?.on === "healing" && st.modifier.op === "max"));
  assert.ok(!b.effects.some((st) => "manual" in st), "nothing is left to the DM");
  const read = readEntry("spell", b);
  assert.ok(read.lines.some((l) => /healing at its highest/.test(l)), read.lines.join(" | "));
  assert.deepEqual(read.doesNot, [], "the reading hands the DM nothing");
  const fail = h.effects.find((st) => st.save === "con").onFail;
  assert.deepEqual(fail.filter((st) => st.modifier).map((st) => [st.modifier.on, st.modifier.op, st.ends.on, st.ends.of]), [["attack.roll", "disadvantage", "turnStart", "source"], ["check", "disadvantage", "turnStart", "source"]]);
  assert.equal(h.tier, "assist", "the object is still the DM's");
  // The linter holds the new hook to its one shape.
  const bad = (m) => lintEntry("spells", { ...b, effects: [{ modifier: m }] }, { strict: false }).join("\n");
  assert.match(bad({ on: "healing", op: "max", value: 3 }), /a modifier on healing is a modifier step/);
  assert.match(bad({ on: "healing", op: "add", value: 3 }), /a modifier on healing is a modifier step/);
});

for (const grid of [undefined, "square"]) {
  const g = grid ?? "hex";
  test(`${g}: Beacon of Hope on three creatures: each has Advantage on Wisdom saves and Death Saving Throws, the fourth has neither; one out of range is refused`, () => {
    const { s } = table(grid);
    // 35 feet off is out of range on either grid: the cast is refused and nothing changes.
    put(s, "rogue", 7, 0);
    const before = json(s);
    no(apply(s, { type: "cast", actor: "cleric", spell: "beacon-of-hope", slot: 3, targets: ["cleric", "fighter", "rogue"] }, DM));
    assert.equal(json(s), before, "a refused cast changes nothing");
    put(s, "rogue", 6, 0);                                           // 30 feet: in range
    const r = beacon(s);
    assert.deepEqual(r.events.find((e) => e.type === "cast").targets.sort(), ["cleric", "fighter", "rogue"]);
    const fx = live(s, "beacon-of-hope");
    assert.equal(fx.conc, true);
    for (const id of ["cleric", "fighter", "rogue"]) assert.deepEqual(fx.parts.filter((p) => p.target === id).map((p) => p.modifier.on).sort(), ["healing", "save.death", "save.wis"], id);
    assert.ok(!fx.parts.some((p) => p.target === "wizard"));
    assert.deepEqual(wisSaves(s), { cleric: "adv", fighter: "adv", rogue: "adv", wizard: "normal" });
    // Death Saving Throws: the fighter (a target) and the wizard (not) drop to 0 in a fight and roll at the start of their turns.
    put(s, "rogue", 0, 1);
    ok(apply(s, { type: "startEncounter", center: { q: 0, r: 0 }, radius: 14 }, DM));
    for (const id of ["fighter", "wizard"]) ok(apply(s, { type: "harm", actor: id, amount: 10, dtype: "slashing" }, DM));
    const modes = {};
    for (let i = 0; i < 40 && Object.keys(modes).length < 2; i++) {
      for (const e of ok(apply(s, { type: "endTurn", actor: current(s) }, DM)).events) if (e.type === "deathSave" && !(e.id in modes)) modes[e.id] = e.mode ?? "normal";
    }
    assert.deepEqual(modes, { fighter: "adv", wizard: "normal" });
  });
}

test("healing at its highest: Cure Wounds and a Potion of Healing on a target count every die at its highest, on the creature left out they are rolled; the note says so", () => {
  const { s } = table();
  beacon(s);
  const wis = Math.floor((s.entities.cleric.abil.wis - 10) / 2);
  const r = ok(apply(s, { type: "cast", actor: "cleric", spell: "cure-wounds", slot: 1, target: "fighter" }, DM));
  const h = healOf(r, "fighter");
  assert.equal(h.amount, 16 + wis, json(h));
  assert.ok(h.dice.length === 2 && h.dice.every((d) => d.sides === 8 && d.value === 8 && d.max === true), json(h.dice));
  assert.equal(h.rolled, undefined, "the faces and the bonus make the amount");
  assert.equal(s.entities.fighter.hp, 10 + 16 + wis);
  const note = r.events.find((e) => e.type === "note" && e.id === "fighter");
  assert.equal(note?.text, `${s.entities.fighter.name}'s healing counts every die at its highest: 2d8 at 16, plus ${wis}, ${16 + wis} Hit Points`, json(note));
  // The wizard was left out: its Cure Wounds is rolled, and no note.
  const many = [];
  for (let i = 0; i < 6; i++) {
    s.entities.wizard.hp = 10;
    const w = ok(apply(s, { type: "cast", actor: "cleric", spell: "cure-wounds", slot: 1, target: "wizard" }, DM));
    many.push(healOf(w, "wizard"));
    assert.ok(!w.events.some((e) => e.type === "note" && /at its highest/.test(e.text)));
    s.entities.cleric.slots[1] = 4;
  }
  assert.ok(many.every((x) => x.dice.every((d) => !d.max)), "rolled faces");
  assert.ok(many.some((x) => x.amount < 16 + wis), json(many.map((x) => x.amount)));
  // A Potion of Healing (2d4 + 2), given to the rogue (a target) and drunk: 10.
  ok(apply(s, { type: "give", actor: "rogue", item: "potion-of-healing" }, DM));
  Object.assign(s.entities.rogue, { hp: 10, maxHp: 100 });           // giving gear remakes the rogue from its sheet
  const key = s.entities.rogue.sheet.items.find((x) => x.item === "potion-of-healing").id;
  const p = ok(apply(s, { type: "use", actor: "rogue", item: key }, DM));
  assert.equal(healOf(p, "rogue").amount, 10, json(healOf(p, "rogue")));
  assert.equal(s.entities.rogue.hp, 20);
});

test("healing at its highest on other paths: Second Wind (a feature) and a Hit Point Die; Temporary Hit Points are rolled as usual", () => {
  const { s } = table();
  beacon(s);
  // Second Wind: 1d10 + the fighter's level.
  s.entities.fighter.uses.secondWind = 1;
  const sw = ok(apply(s, { type: "secondWind", actor: "fighter" }, DM));
  assert.equal(healOf(sw, "fighter").amount, 10 + s.entities.fighter.level, json(healOf(sw, "fighter")));
  // A Hit Point Die spent while the modifier holds (Beacon of Hope lasts a minute and a Short Rest an hour, so the part is put on by hand here) counts at its highest too.
  ok(apply(s, { type: "shortRest", open: true }, DM));
  assert.equal(live(s, "beacon-of-hope"), undefined, "the hour of the rest outlasted the spell");
  const fx = startEffect(s, { name: "Beacon of Hope", spell: "beacon-of-hope", source: "cleric", conc: true, duration: "1 minute", level: 3 });
  fx.parts.push({ target: "rogue", modifier: { on: "healing", op: "max" } });
  Object.assign(s.entities.rogue, { hp: 10, hd: 1 });
  const con = Math.floor((s.entities.rogue.abil.con - 10) / 2);
  const hd = ok(apply(s, { type: "spendHitDie", id: "rogue" }, DM));
  assert.equal(healOf(hd, "rogue").amount, Math.max(1, s.entities.rogue.hitDie + con), json(healOf(hd, "rogue")));
  // Temporary Hit Points are not healing: False Life (2d4 + 4) on the cleric, a target, is rolled as usual.
  s.entities.cleric.spells.push("false-life");
  const th = [];
  for (let i = 0; i < 6; i++) {
    Object.assign(s.entities.cleric, { tempHp: 0 }); s.entities.cleric.slots[1] = 4;
    const e = ok(apply(s, { type: "cast", actor: "cleric", spell: "false-life", slot: 1 }, DM)).events.find((x) => x.type === "tempHp");
    assert.ok(e.dice.every((d) => !d.max), json(e));
    th.push(e.amount);
  }
  assert.ok(th.some((n) => n < 12), json(th));
});

test("Concentration lost ends all of it together: no more Advantage, healing rolled again", () => {
  const { s } = table();
  beacon(s);
  assert.equal(wisSaves(s).fighter, "adv");
  // Casting Bless (Concentration) ends Beacon of Hope.
  const r = ok(apply(s, { type: "cast", actor: "cleric", spell: "bless", slot: 1, targets: ["wizard"] }, DM));
  assert.ok(r.events.some((e) => e.type === "effectEnd" && e.name === "Beacon of Hope"), json(r.events.map((e) => e.type)));
  assert.equal(live(s, "beacon-of-hope"), undefined);
  assert.deepEqual(wisSaves(s), { cleric: "normal", fighter: "normal", rogue: "normal", wizard: "normal" });
  const amounts = [];
  for (let i = 0; i < 6; i++) {
    s.entities.fighter.hp = 10; s.entities.cleric.slots[1] = 4;
    const h = healOf(ok(apply(s, { type: "cast", actor: "cleric", spell: "cure-wounds", slot: 1, target: "fighter" }, DM)), "fighter");
    assert.ok(h.dice.every((d) => !d.max));
    amounts.push(h.amount);
  }
  assert.ok(new Set(amounts).size > 1, json(amounts));
});

// ---------- Heat Metal ----------
// The cleric casts Heat Metal (as a bard or druid would) at the goblin, in a fight, on the cleric's turn.
function heated(grid, con) {
  const { s, gid } = table(grid);
  s.entities.cleric.spells.push("heat-metal");
  put(s, gid, 4, 0);
  Object.assign(s.entities[gid], { hp: 500, maxHp: 500 });
  s.entities[gid].abil.con = con;
  ok(apply(s, { type: "startEncounter", center: { q: 0, r: 0 }, radius: 14 }, DM));
  turnOf(s, "cleric");
  const r = ok(apply(s, { type: "cast", actor: "cleric", spell: "heat-metal", slot: 2, target: gid }, DM));
  return { s, gid, r };
}
const goblinAttack = (s, gid) => ok(apply(s, { type: "act", actor: gid, action: "scimitar", target: "fighter" }, DM)).events.find((e) => e.type === "attack");
const goblinCheck = (s, gid) => ok(apply(s, { type: "check", actor: gid, skill: "athletics", dc: 10 }, DM)).events.find((e) => e.type === "check");

for (const grid of [undefined, "square"]) {
  const g = grid ?? "hex";
  test(`${g}: Heat Metal: a failed save gives Disadvantage on the creature's next attack roll and ability check, gone at the start of the caster's next turn; the DM is told about the drop`, () => {
    const { s, gid, r } = heated(grid, 1);
    assert.ok(r.events.some((e) => e.type === "save" && e.id === gid && !e.success), json(r.events.filter((e) => e.type === "save")));
    assert.ok(r.events.some((e) => e.type === "manual" && /drops the red-hot object if it can/.test(e.text) && /ends Heat Metal on that creature alone/.test(e.text)));
    const fx = live(s, "heat-metal");
    assert.deepEqual(fx.parts.filter((p) => p.target === gid && !p.ended).map((p) => p.modifier.on).sort(), ["attack.roll", "check"]);
    put(s, "fighter", 5, 0);                                         // beside the goblin, for its scimitar
    turnOf(s, gid);
    assert.equal(goblinCheck(s, gid).mode, "dis");
    assert.equal(goblinAttack(s, gid).mode, "dis");
    turnOf(s, "cleric");
    assert.ok(!live(s, "heat-metal").parts.some((p) => !p.ended && p.modifier), "ended at the start of the caster's turn");
    assert.ok(live(s, "heat-metal"), "the spell goes on");
    turnOf(s, gid);
    assert.equal(goblinAttack(s, gid).mode ?? "normal", "normal");
  });
}

test("Heat Metal: a success keeps the object and the Disadvantage (as before); the DM, and only the DM, ends it on the creature alone and the spell goes on", () => {
  const { s, gid, r } = heated(undefined, 40);
  assert.ok(r.events.some((e) => e.type === "save" && e.id === gid && e.success));
  const fx = live(s, "heat-metal");
  assert.deepEqual(fx.parts.filter((p) => p.target === gid && !p.ended).map((p) => p.modifier.on).sort(), ["attack.roll", "check"]);
  // A player (the cleric's owner) may end the whole spell, but not the creature's part alone.
  const before = json(s);
  no(apply(s, { type: "endEffect", effect: fx.id, target: gid }, PAT), /Only the DM can end Heat Metal on one creature/);
  assert.equal(json(s), before);
  no(apply(s, { type: "endEffect", effect: fx.id, target: "fighter" }, DM), /changes none of/);
  no(apply(s, { type: "endEffect", effect: fx.id, target: "nobody" }, DM), /No such creature/);
  const e = ok(apply(s, { type: "endEffect", effect: fx.id, target: gid }, DM));
  assert.ok(e.events.some((x) => x.type === "note" && x.id === gid && /no longer affects/.test(x.text)));
  assert.ok(!e.events.some((x) => x.type === "effectEnd"), "the spell goes on");
  assert.ok(live(s, "heat-metal"));
  assert.ok(!live(s, "heat-metal").parts.some((p) => !p.ended && p.target === gid));
  put(s, "fighter", 5, 0);
  turnOf(s, gid);
  assert.equal(goblinAttack(s, gid).mode ?? "normal", "normal");
});

test("healing a feature cut to what the creature can take keeps its true amount under Beacon of Hope (#1367 review)", async () => {
  const { heal } = await import("../src/engine/rolls.js");
  const { s } = table();
  beacon(s);
  const t = s.entities.fighter; t.hp = 95;
  const ev = [], r = { total: 12, bonus: 0, dice: [{ sides: 8, value: 5 }, { sides: 8, value: 7 }] };
  heal(s, t, Math.min(r.total, t.maxHp - t.hp), ev, r);       // as features.js does
  assert.equal(t.hp, 100);
  assert.equal(ev.find((e) => e.type === "heal").amount, 5, "the event says what was regained, not the dice at their highest");
  assert.ok(!ev.some((e) => e.type === "note" && /at its highest/.test(e.text)));
  const ev2 = [], t2 = s.entities.rogue; t2.hp = 10;
  heal(s, t2, r.total, ev2, r);                                // not cut: the most still applies
  assert.equal(ev2.find((e) => e.type === "heal").amount, 16);
});
