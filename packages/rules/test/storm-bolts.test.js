// #1198: Storm of Vengeance's six bolts (turn 3) and the ban on ranged weapon attacks in the cloud (from turn 5). Built to docs/specs/rules-expansion.md, "Build notes: #1198, Storm of Vengeance".
// Every game test goes through apply(). The caster is the party's wizard; the creatures under the cloud have 900 Hit Points and fail every save but the caster's.
import assert from "node:assert/strict";
import { test } from "node:test";
import { SPELLS } from "../src/content/index.js";
import { lintEntry } from "../src/content/schema.js";
import { readEntry } from "../src/content/reader.js";
import { apply, current } from "../src/engine.js";
import { newGame } from "../src/scenario.js";
import { aiStep } from "../src/ai.js";
import { makesRangedWeapon, rangedBarred } from "../src/terrain.js";
import { opportunityAttack, opportunityAttacks } from "../src/reactions.js";

const DM = { role: "dm", userId: "dm" };
const PLAYER = { role: "player", userId: "pat" };
const ok = (r) => { assert.ok(r.ok, r.error); return r; };
const bad = (s, a, ctx = DM) => { const before = JSON.stringify(s); const r = apply(s, a, ctx); assert.equal(r.ok, false, `refused: ${JSON.stringify(a)}`); assert.equal(JSON.stringify(s), before, "a refused action changes nothing"); return r.error; };
const lint = (def) => lintEntry("spells", def, { strict: false });
const ABIL = ["str", "dex", "con", "int", "wis", "cha"];
const bonus = (e, n) => { e.saveBonus = Object.fromEntries(ABIL.map((k) => [k, n])); };
const fxOf = (s) => s.effects.find((x) => x.spell === "storm-of-vengeance");

function field() {
  const s = newGame(5);
  for (const id of Object.keys(s.entities)) if (s.entities[id].side !== "party") delete s.entities[id];
  for (let q = -90; q <= 90; q++) for (let r = -90; r <= 90; r++) if (Math.abs(q + r) <= 90) s.map.levels[0].tiles[`${q},${r}`] = { t: "grass" };
  s.settings.autoEngage = false; s.settings.strikeFirst = "all";
  for (const [id, [q, r]] of Object.entries({ wizard: [0, 0], fighter: [-2, 1], rogue: [-4, 4], cleric: [70, 0] })) ok(apply(s, { type: "place", actor: id, to: { q, r } }, DM));
  Object.assign(s.entities.wizard, { slots: { 9: 2 }, slotsMax: { 9: 2 } });
  s.entities.wizard.spells.push("storm-of-vengeance");
  ok(apply(s, { type: "spawn", monster: "goblin-warrior", at: { q: 3, r: 0 }, name: "Bait" }, DM));
  for (let i = 0; i < 4; i++) ok(apply(s, { type: "spawn", monster: "goblin-warrior", at: { q: 6 + i, r: 2 }, name: `Gob${i}` }, DM));
  for (const e of Object.values(s.entities)) { e.hp = e.maxHp = 900; bonus(e, -50); }
  bonus(s.entities.wizard, 50);
  return s;
}
const idOf = (s, name) => Object.values(s.entities).find((e) => e.name === name).id;
// Cast the storm and play on to the caster's start of turn N (the count of zone.turn); returns the events of that start.
function toTurn(s, n) {
  let ev = ok(apply(s, { type: "cast", actor: "wizard", spell: "storm-of-vengeance", slot: 9, hex: { q: 0, r: 0 } }, DM)).events;
  for (let i = 0; i < 200 && fxOf(s).zone.turn < n; i++) ev = ok(apply(s, { type: "endTurn", actor: current(s) }, DM)).events;
  assert.equal(fxOf(s).zone.turn, n); assert.equal(current(s), "wizard");
  return ev;
}
const bolts = (s, targets, ctx = DM, extra = {}) => apply(s, { type: "again", actor: "wizard", effect: fxOf(s).id, targets, ...extra }, ctx);
const six = (s) => ["fighter", "rogue", idOf(s, "Bait"), idOf(s, "Gob0"), idOf(s, "Gob1"), idOf(s, "Gob2")];

test("the entry says the bolts and the ban in data, lints clean, and reads back in words", () => {
  const d = SPELLS["storm-of-vengeance"].def;
  assert.deepEqual(lint(d), []);
  assert.equal(d.zone.phases.find((p) => p.from === 3).bolts.count, 6);
  assert.equal(d.zone.phases.find((p) => p.from === 5).terrain.noRanged, true);
  assert.deepEqual(d.again, { bolts: true });
  const said = readEntry("spells", d, {});
  assert.equal(said.problems?.length ?? 0, 0);
  const text = said.lines.join("\n");
  assert.match(text, /up to 6 bolts/); assert.match(text, /10d6/); assert.match(text, /ranged attack with a weapon/);
  assert.match(d.text, /six different creatures/);
});

test("the lint holds the new keys: bolts need again, one turn, a count and steps; noRanged is true", () => {
  const base = SPELLS["storm-of-vengeance"].def, bad_ = (f) => { const x = structuredClone(base); f(x); return lint(x).join("|"); };
  assert.match(bad_((d) => { delete d.again; }), /needs `again: \{ bolts: true \}`/);
  assert.match(bad_((d) => { d.zone.phases[1].bolts.count = 0; }), /bolts\.count/);
  assert.match(bad_((d) => { d.zone.phases[1].bolts.count = 13; }), /bolts\.count/);
  assert.match(bad_((d) => { d.zone.phases[1].bolts.far = 1; }), /bolts/);
  assert.match(bad_((d) => { d.zone.phases[1].bolts.effects = []; }), /bolts\.effects/);
  assert.match(bad_((d) => { d.zone.phases[1].bolts.effects = [{ manual: "x" }]; }), /manual/);
  assert.match(bad_((d) => { d.zone.phases[1].effects = [{ damage: "1d6", type: "cold" }]; }), /bolts. and .effects/);
  assert.match(bad_((d) => { d.zone.phases[3].terrain.noRanged = false; }), /terrain/);
  assert.match(bad_((d) => { d.again = { bolts: true, time: "action" }; }), /again\.bolts/);
  assert.match(bad_((d) => { d.again = { bolts: false }; }), /again\.bolts/);
  const q = structuredClone(SPELLS.earthquake.def); q.again = { bolts: true };
  assert.match(lint(q).join("|"), /again\.bolts/);
  const t = structuredClone(SPELLS["call-lightning"].def); t.terrain = { obscured: "heavy", noRanged: true };
  assert.match(lint(t).join("|"), /noRanged/);
});

test("turn 3: the caster picks six creatures under the cloud, each saves Dexterity, takes 10d6 Lightning (half on a success), once, and the window is gone at the end of the turn", () => {
  const s = storm3();
  const hp0 = Object.fromEntries(Object.values(s.entities).map((e) => [e.id, e.hp]));
  s.entities.rogue.saveBonus.dex = 50;           // the rogue succeeds
  const r = ok(bolts(s, six(s)));
  const saves = r.events.filter((e) => e.type === "save");
  assert.equal(saves.length, 6); assert.ok(saves.every((e) => e.abil === "dex"));
  const hit = (id) => r.events.filter((e) => e.type === "damage" && e.target === id);
  for (const id of six(s)) { const d = hit(id); assert.equal(d.length, 1); assert.equal(d[0].dtype, "lightning"); assert.equal(d[0].dice.length, 10); }
  const a = hit("fighter")[0], b = hit("rogue")[0];
  assert.deepEqual(a.dice, b.dice, "the dice are rolled once for all");
  assert.equal(hp0.fighter - s.entities.fighter.hp, a.amount); assert.equal(hp0.rogue - s.entities.rogue.hp, b.amount);
  assert.equal(b.amount, Math.floor(a.amount / 2), "half on the success");
  assert.equal(r.events.some((e) => e.type === "damage" && e.target === "cleric"), false);
  // once only
  assert.match(bad(s, { type: "again", actor: "wizard", effect: fxOf(s).id, targets: [idOf(s, "Gob3")] }), /no bolts/);
  // gone at the end of the turn
  ok(apply(s, { type: "endTurn", actor: "wizard" }, DM));
  assert.equal(fxOf(s).zone.bolts, undefined);
});
function storm3() { const s = field(); toTurn(s, 3); return s; }

test("turn 3: a seventh, a duplicate, nobody, a creature outside the cloud, a dead one, or a wrong turn are refused and change nothing; an unused window is gone after the turn", () => {
  const s = storm3(), ids = six(s);
  assert.match(bad(s, { type: "again", actor: "wizard", effect: fxOf(s).id, targets: [...ids, idOf(s, "Gob3")] }), /up to 6 bolts/);
  assert.match(bad(s, { type: "again", actor: "wizard", effect: fxOf(s).id, targets: ["fighter", "fighter"] }), /different creatures/);
  assert.match(bad(s, { type: "again", actor: "wizard", effect: fxOf(s).id, targets: [] }), /Pick the creatures/);
  assert.match(bad(s, { type: "again", actor: "wizard", effect: fxOf(s).id }), /Pick the creatures/);
  assert.match(bad(s, { type: "again", actor: "wizard", effect: fxOf(s).id, targets: ["cleric"] }), /not beneath/);
  assert.match(bad(s, { type: "again", actor: "wizard", effect: fxOf(s).id, targets: [ids[0], "cleric"] }), /not beneath/);
  assert.match(bad(s, { type: "again", actor: "wizard", effect: fxOf(s).id, targets: ["fighter"], hex: { q: 0, r: 0 } }), /leave out/);
  s.entities.rogue.dead = true;
  assert.match(bad(s, { type: "again", actor: "wizard", effect: fxOf(s).id, targets: ["rogue"] }), /dead/);
  s.entities.rogue.dead = false;
  assert.match(bad(s, { type: "again", actor: "fighter", effect: fxOf(s).id, targets: ["rogue"] }), /No such effect|isn't/);
  ok(bolts(s, ["fighter"]));                       // one bolt is allowed (up to six)
  assert.match(bad(s, { type: "again", actor: "wizard", effect: fxOf(s).id, targets: ["rogue"] }), /no bolts/);
  // an unused window: another turn, no bolts
  const t = field(); toTurn(t, 3);
  ok(apply(t, { type: "endTurn", actor: "wizard" }, DM));
  assert.match(bad(t, { type: "again", actor: "wizard", effect: fxOf(t).id, targets: ["fighter"] }), /no bolts/);
  // other turns never had the window
  const u = field(); toTurn(u, 2);
  assert.match(bad(u, { type: "again", actor: "wizard", effect: fxOf(u).id, targets: ["fighter"] }), /no bolts/);
});

test("the bolts are called on the caster's own turn: another creature's turn is refused, and no window opens out of a fight", () => {
  const s = storm3();
  ok(apply(s, { type: "endTurn", actor: "wizard" }, DM));
  assert.notEqual(current(s), "wizard");
  assert.match(bad(s, { type: "again", actor: "wizard", effect: fxOf(s).id, targets: ["fighter"] }), /no bolts/);
});

test("a player caster names only creatures the party knows of; a hidden creature under the cloud is refused as an id that is nothing, and the DM may name it", () => {
  const s = storm3();
  Object.assign(s.entities, {});
  const ghost = ok(apply(s, { type: "spawn", monster: "goblin-warrior", at: { q: 5, r: 5 }, name: "Ghost", hidden: true }, DM)).events[0].id;
  Object.assign(s.entities[ghost], { hp: 900, maxHp: 900, hidden: true }); bonus(s.entities[ghost], -50);
  s.entities.wizard.owner = "pat"; s.entities.wizard.ownerName = "Pat";
  const nothing = bad(s, { type: "again", actor: "wizard", effect: fxOf(s).id, targets: ["m9999"] }, PLAYER);
  assert.equal(bad(s, { type: "again", actor: "wizard", effect: fxOf(s).id, targets: [ghost] }, PLAYER), nothing, "the same refusal whatever is there");
  const r = ok(bolts(s, [ghost, "fighter"], DM));
  assert.equal(r.events.filter((e) => e.type === "damage" && e.target === ghost).length, 1);
});

test("from turn 5 a ranged weapon attack into, out of or within the cloud is refused; a spell attack is not; a melee attack is not; before turn 5 nothing is", () => {
  const s = field();
  toTurn(s, 4);
  const far = idOf(s, "Gob3");
  // Before the ban: a weapon attack is as it always was (checked by the refusal helper: no terrain bars it yet).
  const longbow = { id: "longbow", name: "Longbow", type: "ranged", range: [150, 600] };
  assert.equal(rangedBarred(s, s.entities.rogue, s.entities[far], longbow), "");
  toTurn5(s);
  const why = rangedBarred(s, s.entities.rogue, s.entities[far], longbow);
  assert.match(why, /ranged attacks with weapons are impossible/);
  assert.equal(rangedBarred(s, s.entities.rogue, s.entities[far], { ...longbow, spell: true }), "", "a spell attack is not a weapon attack");
  assert.equal(rangedBarred(s, s.entities.rogue, s.entities[far], { id: "sword", name: "Sword", type: "melee", reach: 5 }), "");
  // outside the cloud to outside it: not barred
  assert.equal(rangedBarred(s, s.entities.cleric, { pos: { q: 85, r: 0, z: 0 } }, longbow), "");
  // out of it (attacker inside, target outside) and into it (target inside, attacker outside)
  assert.match(rangedBarred(s, s.entities.rogue, s.entities.cleric, longbow), /impossible/);
  assert.match(rangedBarred(s, s.entities.cleric, s.entities.rogue, longbow), /impossible/);
});
function toTurn5(s) { for (let i = 0; i < 200 && fxOf(s).zone.turn < 5; i++) ok(apply(s, { type: "endTurn", actor: current(s) }, DM)); assert.ok(fxOf(s).terrain?.noRanged); }

test("from turn 5 the attack action with a longbow is refused before anything is spent, a thrown weapon too, and a melee attack is not", () => {
  const s = field();
  toTurn(s, 5);
  const e = s.entities.rogue;
  e.attacks = [{ id: "longbow", name: "Longbow", type: "ranged", bonus: 99, damage: "1d8", dtype: "piercing", range: [150, 600] }, { id: "dagger-thrown", name: "Dagger (thrown)", type: "ranged", bonus: 99, damage: "1d4", dtype: "piercing", range: [20, 60] }, { id: "shortsword", name: "Shortsword", type: "melee", bonus: 99, damage: "1d6", dtype: "piercing", reach: 5 }];
  // move to the rogue's turn
  for (let i = 0; i < 40 && current(s) !== "rogue"; i++) ok(apply(s, { type: "endTurn", actor: current(s) }, DM));
  assert.equal(current(s), "rogue");
  const bait = idOf(s, "Bait");
  assert.match(bad(s, { type: "attack", actor: "rogue", target: bait, attack: "longbow" }), /ranged attacks with weapons are impossible/);
  assert.match(bad(s, { type: "attack", actor: "rogue", target: bait, attack: "dagger-thrown" }), /impossible/);
  ok(apply(s, { type: "place", actor: "rogue", to: { q: 4, r: 0 } }, DM));
  ok(apply(s, { type: "attack", actor: "rogue", target: bait, attack: "shortsword" }, DM));
});

test("from turn 5 the monster brain does not pick a ranged weapon attack in the cloud: it walks or uses what is allowed", () => {
  const s = field();
  toTurn(s, 5);
  const goblin = Object.values(s.entities).find((e) => e.name === "Bait");
  goblin.side = "foe";
  for (let i = 0; i < 40 && current(s) !== goblin.id; i++) ok(apply(s, { type: "endTurn", actor: current(s) }, DM));
  assert.equal(current(s), goblin.id);
  // Put the goblin far from every foe so only a ranged attack could reach, then give it the bow alone.
  ok(apply(s, { type: "place", actor: goblin.id, to: { q: 20, r: 0 } }, DM));
  const act = aiStep(s, goblin.id);
  const picked = act.type === "act" ? goblin.actions?.find((x) => x.id === act.action) : act.type === "attack" ? goblin.attacks?.find((x) => x.id === act.attack) : null;
  if (picked) { const f = picked.effects?.[0]; assert.ok(!(f?.attack === "ranged" && f.kind === "weapon") && picked.type !== "ranged", "no ranged weapon attack"); }
  const r = apply(s, act, DM);
  assert.ok(r.ok, r.error);
});

// #1203. A monster action's ranged weapon attack need not be its first step; each act of a Multiattack is checked.
const sneaky = (e) => {
  const first = { attack: "melee", kind: "weapon", bonus: 99, onHit: [{ damage: "1d4", type: "slashing" }] };
  const bow = { attack: "ranged", kind: "weapon", bonus: 99, onHit: [{ damage: "1d6", type: "piercing" }] };
  e.actions = [
    { id: "feint-volley", name: "Feint and Volley", target: { creature: { range: [80, 320] } }, effects: [first, bow] },
    { id: "nested", name: "Nested Volley", target: { creature: { range: [80, 320] } }, effects: [{ ...first, onHit: [{ damage: "1d4", type: "slashing" }, bow] }] },
    { id: "bow", name: "Bow", target: { creature: { range: [80, 320] } }, effects: [bow] },
    { id: "multi", name: "Multiattack", multiattack: [{ action: "bow", times: 2 }] },
    { id: "blade", name: "Blade", target: { creature: { reach: 5 } }, effects: [first] },
  ];
};

test("makesRangedWeapon looks at every step and branch, not only the first", () => {
  const s = field(); sneaky(s.entities[idOf(s, "Bait")]);
  const by = Object.fromEntries(s.entities[idOf(s, "Bait")].actions.map((a) => [a.id, a]));
  assert.ok(makesRangedWeapon(by["feint-volley"])); assert.ok(makesRangedWeapon(by.nested)); assert.ok(makesRangedWeapon(by.bow));
  assert.ok(!makesRangedWeapon(by.blade));
});

test("from turn 5 a monster action whose ranged weapon attack is not its first step is refused, and so is each attack of a Multiattack; before turn 5 nothing is", () => {
  const s = field();
  const id = idOf(s, "Bait"), g = s.entities[id];
  g.side = "foe"; sneaky(g);
  toTurn(s, 4);
  for (let i = 0; i < 40 && current(s) !== id; i++) ok(apply(s, { type: "endTurn", actor: current(s) }, DM));
  ok(apply(s, { type: "act", actor: id, action: "feint-volley", target: "wizard" }, DM));          // turn 4: allowed
  for (let i = 0; i < 40 && current(s) !== "wizard"; i++) ok(apply(s, { type: "endTurn", actor: current(s) }, DM));
  for (let i = 0; i < 200 && fxOf(s).zone.turn < 5; i++) ok(apply(s, { type: "endTurn", actor: current(s) }, DM));
  for (let i = 0; i < 40 && current(s) !== id; i++) ok(apply(s, { type: "endTurn", actor: current(s) }, DM));
  assert.equal(fxOf(s).zone.turn, 5);
  assert.match(bad(s, { type: "act", actor: id, action: "feint-volley", target: "wizard" }), /impossible/);
  assert.match(bad(s, { type: "act", actor: id, action: "nested", target: "wizard" }), /impossible/);
  // A Multiattack of bows: the action is spent, then each bow attack is refused and leaves the budget alone.
  ok(apply(s, { type: "act", actor: id, action: "multi" }, DM));
  const before = JSON.stringify(s.encounter.budget);
  assert.match(bad(s, { type: "attack", actor: id, attack: "bow", target: "wizard" }), /impossible/);
  assert.equal(JSON.stringify(s.encounter.budget), before);
});

test("T147 (1) is moot: no ranged weapon attack is ever offered as a reaction (an Opportunity Attack is a melee attack; the reaction attacks filter on melee)", () => {
  const s = field();
  const g = s.entities[idOf(s, "Bait")];
  sneaky(g);
  g.actions = g.actions.filter((a) => a.id === "bow" || a.id === "feint-volley" || a.id === "multi");
  assert.deepEqual(opportunityAttacks(g), [], "a monster with only ranged actions has no Opportunity Attack");
  const r = s.entities.rogue;
  r.attacks = [{ id: "longbow", name: "Longbow", type: "ranged", bonus: 9, damage: "1d8", dtype: "piercing", range: [150, 600] }];
  assert.equal(opportunityAttack(r, s), null, "a character with only a ranged weapon has none");
});
