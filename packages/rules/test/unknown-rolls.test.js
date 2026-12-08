// #1483 (DEBT T249 (1), (3)): what was left of "a roll is made as if the creatures the party does not know of were not there; the DM alone is told".
//   (1) An attacker the party does not know of for another reason than the Hide action (out of everyone's sight under `los` or `light`), against a target the party knows of, rolled on the real state:
//       a second such creature changed the number of d20s drawn, so every roll after it, and whether the target was hit. Now its roll is read from the state with the other creatures the party does not
//       know of left out (engine/resolve.js `lurkersFor`, `rollAlone`), Sneak Attack's ally beside the target too, and the DM alone is told what they give by the rules.
//   (3) A creature the party saw that took the Hide action planned on the real state (ai.js `there`); now it plans as the party knows of it but for its hiding (`unseenPlanner`).
// #1486 (DEBT T253 (1) to (3)), at the end: a rider on a mount the DM hid knocked Prone, Stealth Attack's test at the end of the turn, and where a creature that took the Hide action walks.
// Each case is held to the same table with the creature dead and with nobody there (the roll's event, the dice left in the seed, the notes), and the `alive` ones fail with the fix out. The controls: with a
// target the party does not know of either, the real state as before. The twins are packages/server/test/twin-unknown-rolls.test.js.
import assert from "node:assert/strict";
import { test } from "node:test";
import { aiStep } from "../src/ai.js";
import { derive } from "../src/derive.js";
import { apply, current, makeEntity } from "../src/engine.js";
import { die } from "../src/rng.js";
import { newGame } from "../src/scenario.js";
import { unknown } from "../src/vision.js";

const DM = { role: "dm", userId: "dm" };
const must = (s, a) => { const r = apply(s, a, DM); assert.ok(r.ok, `${a.type}: ${r.error}`); return r; };
const byName = (s, name) => Object.values(s.entities).find((e) => e.name === name);
const WHO = ["alive", "dead", "nobody"];
const PARTY = ["wizard", "fighter", "rogue", "cleric"];
const FAR = [{ q: -6, r: 0 }, { q: -6, r: 2 }, { q: -6, r: 4 }, { q: -6, r: -2 }];
const spawn = (s, monster, at, name, more = {}) => { must(s, { type: "spawn", monster, at, name }); return Object.assign(byName(s, name), { hp: 500, maxHp: 500 }, more); };
// The table's dice are drawn until the next two d20s are as wanted (the same number in every world: nothing here has rolled differently yet).
const settle = (s, ok) => { for (let i = 0; i < 4000; i++) { const g = { rng: structuredClone(s.rng) }; if (ok(die(g, 20), die(g, 20))) return; die(s, 20); } assert.fail("no such dice"); };
// An open field with the party (wizard, fighter, rogue, cleric) at `party`. `sight`: "dark" is the `light` rule on a map with no light and a party with no Darkvision; "los" the `los` rule.
// `setup(s)` makes the creatures the fight starts with; then the fight, and "Lurker" (`lurk`: { monster, at, side, more }) put where it stands by hand, so it is not in the fight; then `turn`'s turn.
function table({ who, party, sight, setup, lurk, turn }) {
  const s = newGame(5);
  for (const id of Object.keys(s.entities)) if (s.entities[id].side !== "party") delete s.entities[id];
  const lv = s.map.levels[0];
  for (const k of Object.keys(lv.tiles)) lv.tiles[k] = { t: "grass" };
  s.map.walls = []; s.map.objects = [];
  must(s, { type: "setting", key: "autoEngage", value: false });
  must(s, { type: "setting", key: "sight", value: sight === "dark" ? "light" : sight });
  if (sight === "dark") { lv.light = "dark"; for (const id of PARTY) { s.entities[id].senses = {}; delete s.entities[id].light; } }
  let left = PARTY.map((id, i) => [id, party[i]]);
  for (let n = 0; left.length && n < 4; n++) left = left.filter(([id, to]) => !apply(s, { type: "place", actor: id, to }, DM).ok);
  assert.equal(left.length, 0, "the party is placed");
  for (const id of PARTY) Object.assign(s.entities[id], { hp: 300, maxHp: 300 });
  setup(s);
  must(s, { type: "startEncounter", center: { q: 0, r: 0 }, radius: 7 });
  must(s, { type: "spawn", monster: lurk.monster ?? "goblin-warrior", at: { q: -9, r: 0 }, name: "Lurker", hidden: true });
  const l = byName(s, "Lurker");
  Object.assign(l, { pos: { ...lurk.at, z: 0 }, side: lurk.side ?? "wild" }, lurk.more ?? {});
  if (!lurk.hidden) delete l.hidden;
  if (who === "dead") { l.hp = 0; l.dead = true; }
  if (who === "nobody") delete s.entities[l.id];
  else assert.ok(unknown(s, l), "the party does not know of the creature");
  const id = s.entities[turn] ? turn : byName(s, turn).id;
  for (let i = 0; i < 30 && current(s) !== id; i++) must(s, { type: "endTurn", actor: current(s) });
  assert.equal(current(s), id, "the turn");
  return s;
}
const notes = (r) => r.events.filter((e) => e.type === "manual").map((e) => e.text);
const rollOf = (r) => r.events.find((e) => e.type === "attack");
// One case in the three worlds: the roll and the seed after it are those of the table with nobody there; `told` reads the DM's notes with the creature alive.
function held(name, c) {
  test(name, () => {
    const out = {};
    for (const who of WHO) {
      const s = table({ ...c, who });
      c.before?.(s);
      assert.equal(unknown(s, byName(s, c.attacker) ?? s.entities[c.attacker]), true, "the party does not know of the attacker");
      const r = must(s, c.act(s));
      out[who] = { roll: rollOf(r), rng: structuredClone(s.rng), notes: notes(r), events: r.events.filter((e) => e.type !== "manual") };
      assert.ok(r.events.filter((e) => e.type === "manual").every((e) => e.partial === true && !("dice" in e)), "a note is for the DM alone, and has no dice");
    }
    assert.ok(c.roll(out.nobody.roll), `the roll with nobody there: ${JSON.stringify(out.nobody.roll)}`);
    for (const who of ["alive", "dead"]) {
      assert.deepEqual(out[who].roll, out.nobody.roll, `${who}: the roll is that of the table with nobody there`);
      assert.deepEqual(out[who].events, out.nobody.events, `${who}: and so is every other event of the action`);
      assert.deepEqual(out[who].rng, out.nobody.rng, `${who}: the same dice were drawn`);
    }
    if (c.deadToo) c.told(out.dead.notes); else assert.deepEqual(out.dead.notes, [], "nothing to tell with the creature dead");
    assert.deepEqual(out.nobody.notes, [], "or with nobody there");
    c.told(out.alive.notes);
  });
}
const one = (re) => (list) => { assert.equal(list.length, 1, `one note: ${JSON.stringify(list)}`); assert.match(list[0], re); };

// ---------- (1) the attack roll ----------
// The `light` rule, no light: a goblin archer the party cannot see (at 0,0) shoots the party's wizard (at 4,0), which cannot see it: Advantage, two d20s. A creature of a third side stands beside the archer
// and sees it (Darkvision): by the rules a ranged attack in close combat, a Disadvantage that cancels the Advantage, one d20.
const ARCHER = {
  party: [{ q: 4, r: 0 }, FAR[0], FAR[1], FAR[2]], sight: "dark", attacker: "Archer", turn: "Archer",
  setup: (s) => { spawn(s, "goblin-warrior", { q: 0, r: 0 }, "Archer"); },
  lurk: { at: { q: -1, r: 0 } },
  before: (s) => { settle(s, (a, b) => a > 1 && b > a); s.entities.wizard.ac = -40; },
  act: (s) => ({ type: "act", actor: byName(s, "Archer").id, action: "shortbow", target: "wizard" }),
};
held("an archer in the dark shoots the party's wizard, with a creature beside the archer that the party does not know of either: two d20s, as with nobody there", {
  ...ARCHER,
  roll: (x) => x.mode === "adv" && x.rolls.length === 2 && JSON.stringify(x.why) === '["attacker in darkness"]' && x.hit,
  told: one(/^Archer's Shortbow is a ranged attack roll with Lurker within 5 feet of Archer, which the party does not know of: by the rules that is Disadvantage\. The engine rolled two d20s .* with Advantage, which the Disadvantage would have cancelled, leaving the first/),
});
// The `los` rule: the party looks through a slot between two walls at a goblin of a third side (Mark, at 4,0); a wolf behind one wall (Biter, at 4,1) bites it, with a second wolf behind the other (at 5,-1):
// Pack Tactics by the rules, two d20s for one.
const slot = (s) => { const lv = s.map.levels[0].id; s.map.walls = [{ id: "n", level: lv, kind: "wall", a: [18.5, -1.2], b: [18.5, -9] }, { id: "s", level: lv, kind: "wall", a: [18.5, 1.2], b: [18.5, 9] }]; };
const PACK = {
  party: [{ q: -5, r: 0 }, { q: -6, r: 0 }, { q: -7, r: 0 }, { q: -8, r: 0 }], sight: "los", attacker: "Biter", turn: "Biter",
  setup: (s) => { slot(s); spawn(s, "goblin-warrior", { q: 4, r: 0 }, "Mark", { side: "wild" }); spawn(s, "wolf", { q: 4, r: 1 }, "Biter"); },
  lurk: { monster: "wolf", at: { q: 5, r: -1 }, side: "foe" },
  before: (s) => { settle(s, (a, b) => a > 1 && a < 20 && b > a); byName(s, "Mark").ac = -40; assert.equal(unknown(s, byName(s, "Mark")), false, "the party sees the target"); },
  act: (s) => ({ type: "act", actor: byName(s, "Biter").id, action: "bite", target: byName(s, "Mark").id }),
};
held("a wolf out of the party's sight bites a creature the party sees, with a second wolf out of sight beside it: one d20, as with nobody there", {
  ...PACK,
  roll: (x) => x.mode === "normal" && x.rolls.length === 1 && !x.why.length && x.hit,
  told: one(/^Biter's Bite against Mark has Pack Tactics by the rules, because of Lurker, which the party does not know of: Advantage\. The engine rolled one d20/),
});
// A control: the target is one the party does not know of either (the DM hid it), so nothing of the roll is the party's: the real state, as before.
test("the same bite at a creature the party does not know of either: the real state, Pack Tactics counted", () => {
  const s = table({ ...PACK, who: "alive" });
  PACK.before(s);
  byName(s, "Mark").hidden = true;
  const r = must(s, PACK.act(s)), x = rollOf(r);
  assert.ok(x.mode === "adv" && x.rolls.length === 2 && JSON.stringify(x.why) === '["Pack Tactics"]', JSON.stringify(x));
  assert.deepEqual(notes(r), []);
});
// Where such a creature takes a reason away: the archer has no Darkvision, so it cannot see the wizard either (Advantage and Disadvantage: one d20). A creature the DM hid beside the wizard carries a
// light: by the rules the archer sees its target, and the roll has Advantage. The engine rolls the one d20 of the table with nobody there, and the DM is told the mode by the rules.
held("an archer in the dark shoots a wizard it cannot see, with a creature the DM hid beside the wizard that carries a light: one d20, as with nobody there", {
  ...ARCHER,
  setup: (s) => { spawn(s, "goblin-warrior", { q: -2, r: 0 }, "Archer", { senses: {} }); },
  lurk: { at: { q: 5, r: 0 }, hidden: true, more: { light: { bright: 5, dim: 5 } } }, deadToo: true,      // the light a dead creature carries still burns
  roll: (x) => x.mode === "normal" && x.rolls.length === 1 && x.hit,
  told: one(/^Archer's Shortbow against \S+ is Advantage by the rules \(attacker in darkness\), with Lurker counted, which the party does not know of\. The engine rolled one d20 for a normal roll, as if that creature were not there/),
});

// ---------- (1) Sneak Attack ----------
// Sly, a level 9 Rogue on the foes' side, in the dark (the `light` rule) with no Darkvision, shoots the party's wizard: neither sees the other, a normal roll. An ally of Sly's stands beside the wizard
// (Darkvision; the party cannot see it): by the rules Sneak Attack. The engine deals none, as with nobody there, and the DM is told it is owed.
const sly = { name: "Sly", class: "rogue", level: 9, subclass: "thief", abilities: { str: 10, dex: 18, con: 14, int: 12, wis: 12, cha: 10 }, skills: ["stealth", "perception", "acrobatics", "deception"], expertise: ["stealth", "perception", "acrobatics", "deception"], weapons: ["rapier", "shortbow", "club"] };
held("a rogue in the dark shoots the party's wizard, with an ally beside the wizard that the party does not know of either: no Sneak Attack, as with nobody there", {
  party: [{ q: 4, r: 0 }, FAR[0], FAR[1], FAR[2]], sight: "dark", attacker: "hero", turn: "hero",
  setup: (s) => { s.entities.hero = makeEntity(derive(sly).record, { id: "hero", kind: "pc", side: "foe", pos: { q: 0, r: 0, z: 0 } }); s.entities.hero.senses = {}; },
  lurk: { at: { q: 5, r: 0 }, side: "foe" },
  before: (s) => { settle(s, (a) => a > 1 && a < 20); s.entities.wizard.ac = -40; },
  act: () => ({ type: "attack", actor: "hero", attack: "shortbow", target: "wizard" }),
  roll: (x) => x.mode === "normal" && x.rolls.length === 1 && x.hit,
  told: one(/^Sly's Shortbow hit \S+, and by the rules it deals Sneak Attack damage \(5d6\) because Lurker is within 5 feet of \S+ and not Incapacitated, which the party does not know of\. The engine dealt none/),
});

// ---------- (3) the brain of a creature that took the Hide action ----------
// A red dragon wyrmling the party saw (at 4,0) has hidden; the party stands at 2,0, 1,1, 1,0 and 2,1, and a goblin the DM hid at 2,-1. The wyrmling breathes at 2,0, as with nobody there (it kept its fire
// off the goblin and breathed at 2,1). One the DM hid as well plans on the real state, as before.
const cone = (who, more = {}) => {
  const s = table({ who, party: [{ q: 2, r: 1 }, { q: 2, r: 0 }, { q: 1, r: 1 }, { q: 1, r: 0 }], sight: "rooms", setup: (g) => { spawn(g, "red-dragon-wyrmling", { q: 4, r: 0 }, "Wing"); }, lurk: { at: { q: 2, r: -1 }, side: "foe", hidden: true }, turn: "Wing" });
  Object.assign(byName(s, "Wing"), { hiding: { dc: 30 } }, more);
  return aiStep(s, byName(s, "Wing").id);
};
test("a wyrmling that took the Hide action aims its fire as with nobody there", () => {
  const none = cone("nobody");
  assert.ok(none.action === "fire-breath" && none.hex.q === 2 && none.hex.r === 0, JSON.stringify(none));
  for (const who of ["alive", "dead"]) assert.deepEqual({ ...cone(who) }, { ...none }, who);
});
test("a wyrmling the DM hid that also took the Hide action plans on the real state, as before", () => {
  const a = cone("alive", { hidden: true });
  assert.ok(a.action === "fire-breath" && !(a.hex.q === 2 && a.hex.r === 0), JSON.stringify(a));
});

// ---------- #1486 (DEBT T253 (1) to (3)) ----------
// (1) A rider the party sees (Seen, at 4,0) on a wolf the DM hid is knocked Prone: by the rules it saves (Dexterity, DC 10) or falls off. With no mount nothing is rolled, so nothing is: it stays on, and
// the DM alone is told (engine/resolve.js `settleRide`). Where the party knows of the mount, the save is rolled as before.
const rider = (who, hideMount = true) => {
  const s = table({ who, party: FAR, sight: "rooms", setup: (g) => { spawn(g, "goblin-warrior", { q: 4, r: 0 }, "Seen", { abil: { ...g.entities.wizard.abil, dex: 1 } }); }, lurk: { monster: "wolf", at: { q: 4, r: 0 }, side: "foe", hidden: true }, turn: "Seen" });
  const g = byName(s, "Seen"), m = byName(s, "Lurker");
  if (m && !hideMount) delete m.hidden;
  if (m && !m.dead) { g.riding = { on: m.id, controlled: false, size: m.size ?? "medium" }; m.rider = g.id; }
  const r = must(s, { type: "condition", actor: g.id, condition: "prone" });
  return { s, r, g: byName(s, "Seen") };
};
test("a rider the party sees, on a mount the DM hid, knocked Prone: no save is rolled, it stays on, and the DM alone is told", () => {
  const none = rider("nobody");
  for (const who of WHO) {
    const { s, r, g } = rider(who);
    assert.equal(r.events.some((e) => e.type === "save"), false, `${who}: no save`);
    assert.deepEqual(s.rng, none.s.rng, `${who}: the same dice`);
    assert.deepEqual(g.pos, none.g.pos, `${who}: where it is`);
    assert.ok(g.cond.prone, `${who}: Prone`);
    assert.deepEqual(r.events.filter((e) => e.type !== "manual"), none.r.events, `${who}: every other event`);
    if (who !== "alive") { assert.deepEqual(notes(r), [], who); continue; }
    assert.equal(g.riding?.on, byName(s, "Lurker").id, "it stays on");
    assert.ok(r.events.filter((e) => e.type === "manual").every((e) => e.partial === true && !("dice" in e)), "for the DM alone");
    one(/^Seen is knocked Prone while Seen rides Lurker, which the party does not know of: by the rules Seen makes a DC 10 Dexterity saving throw or falls off/)(notes(r));
  }
});
test("a rider on a mount the party knows of, knocked Prone: the save to stay on is rolled, as before", () => {
  const { r } = rider("alive", false);
  assert.ok(r.events.some((e) => e.type === "save" && e.against === "Falling Off"), JSON.stringify(r.events));
  assert.deepEqual(notes(r), []);
});

// (2) Sly, a Thief of the foes' that the party saw, has hidden (at 0,0), shoots the party's wizard with Stealth Attack, walks behind a wall from the whole party (to -2,2) and ends its turn. A creature of a
// third side the DM hid (at -4,2) has a clear line to it: by the rules its hiding ends. It is left out, as with nobody there, and the DM alone is told (engine/resolve.js `finishTurn`, `stealthEnds`). Where
// the party knows of that creature, or does not know of Sly even without its hiding (the DM hid it too), the hiding ends, as before.
const stealthy = (who, { lurkHidden = true, slyHidden = false } = {}) => {
  const s = table({
    who, party: [{ q: 4, r: 0 }, { q: 5, r: 0 }, { q: 6, r: 0 }, { q: 7, r: 0 }], sight: "rooms", turn: "hero", lurk: { at: { q: -4, r: 2 }, hidden: true },
    setup: (g) => { g.map.walls = [{ id: "screen", level: g.map.levels[0].id, kind: "wall", a: [2.5, 2.9], b: [2.5, 80] }]; g.entities.hero = makeEntity(derive(sly).record, { id: "hero", kind: "pc", side: "foe", pos: { q: 0, r: 0, z: 0 } }); },
  });
  settle(s, (a, b) => a > 1 && a < 20 && b > 1 && b < 20);
  s.entities.wizard.ac = -40; s.entities.hero.hiding = { dc: 30 };
  if (slyHidden) s.entities.hero.hidden = true;
  if (!lurkHidden && byName(s, "Lurker")) delete byName(s, "Lurker").hidden;
  must(s, { type: "attack", actor: "hero", attack: "shortbow", target: "wizard", cunning: ["stealth-attack"] });
  assert.ok(s.entities.hero.hiding, "the shot does not end its hiding");
  must(s, { type: "move", actor: "hero", to: { q: -2, r: 2 } });
  return { s, r: must(s, { type: "endTurn", actor: "hero" }) };
};
test("a foe that hid ends its turn after a Stealth Attack behind cover from the party, with a creature the DM hid that sees it: still hidden, and the DM alone is told", () => {
  const none = stealthy("nobody");
  for (const who of WHO) {
    const { s, r } = stealthy(who);
    assert.ok(s.entities.hero.hiding, `${who}: still hidden`);
    assert.equal(r.events.some((e) => e.type === "unhidden"), false, who);
    assert.deepEqual(s.rng, none.s.rng, `${who}: the same dice`);
    assert.deepEqual(notes(r).length, who === "alive" ? 1 : 0, who);
  }
  const { r } = stealthy("alive");
  assert.ok(r.events.filter((e) => e.type === "manual").every((e) => e.partial === true && !("dice" in e)), "for the DM alone");
  one(/^Sly ends its turn without Three-Quarters or Total Cover from Lurker, which the party does not know of: by the rules its Stealth Attack ends its hiding\./)(notes(r));
});
test("the same with a creature the party knows of, or with a foe the DM hid too: its hiding ends, as before", () => {
  for (const o of [{ lurkHidden: false }, { slyHidden: true }]) {
    const { s, r } = stealthy("alive", o);
    assert.equal(s.entities.hero.hiding, undefined, JSON.stringify(o));
    assert.deepEqual(notes(r), [], JSON.stringify(o));
  }
});

// (3) Seen, a goblin the party saw (at 0,0), has hidden; the party's wizard stands at 3,0, and a goblin of Seen's side the DM hid at 2,0, where Seen would stop to strike. It walks as if that goblin were not
// there (engine/world.js `unknownTo`, read as the party knows of it but for its hiding), so it strikes from where it would with nobody there; the DM alone is told of the shared space. One the DM hid as
// well walked on the real map until #1501 (DEBT T260 (2)); now it walks so too.
const walker = (who, more = {}) => {
  const s = table({ who, party: [{ q: 3, r: 0 }, FAR[0], FAR[1], FAR[2]], sight: "rooms", setup: (g) => { spawn(g, "goblin-warrior", { q: 0, r: 0 }, "Seen"); }, lurk: { at: { q: 2, r: 0 }, side: "foe", hidden: true }, turn: "Seen" });
  const g = byName(s, "Seen");
  Object.assign(g, { hiding: { dc: 30 } }, more);
  const told = [];
  for (let i = 0; i < 3 && current(s) === g.id; i++) { const a = aiStep(s, g.id); if (!a) break; told.push(...notes(must(s, a))); }
  return { s, pos: { ...byName(s, "Seen").pos }, told };
};
test("a foe that hid walks up to the party's wizard as with nobody there, with a creature the DM hid where it would stop", () => {
  const none = walker("nobody");
  assert.deepEqual([none.pos.q, none.pos.r], [2, 0], JSON.stringify(none.pos));
  for (const who of ["alive", "dead"]) assert.deepEqual(walker(who).pos, none.pos, who);
  one(/^Seen ended its move in the space where Lurker stands, which the party does not know of\./)(walker("alive").told.filter((t) => /Lurker/.test(t)));
});
// #1501 changed this one (DEBT T260 (2), the lead's ruling): a foe the DM hid as well walked on the real map and stopped short of the goblin's cell; now a creature the party does not know of lays its ways
// out as if the other creatures the party does not know of were not there, so it too strikes from where it would with nobody there, and the DM alone is told of the shared space.
test("a foe the DM hid that also took the Hide action walks as with nobody there too (#1501)", () => {
  const none = walker("nobody", { hidden: true }), a = walker("alive", { hidden: true });
  assert.deepEqual([none.pos.q, none.pos.r], [2, 0], JSON.stringify(none.pos));
  assert.deepEqual(a.pos, none.pos);
  one(/^Seen ended its move in the space where Lurker stands, which the party does not know of\./)(a.told.filter((t) => /Lurker/.test(t)));
});
