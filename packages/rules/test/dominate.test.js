// #1697: Dominate Beast, Dominate Person and Dominate Monster. The creature that fails the save and is charmed is bonded to the caster (docs/specs/companions.md, "Amendment: Dominate Beast, Dominate Person and Dominate Monster"):
// orders `command`, no range, a command that costs no action and is given on the caster's own turn; its own Initiative and turn, played by the caster's player on a turn the caster commanded and by the DM on any other
// (on the order that stands, or as it likes); the bond ends with the charm and leaves nothing behind. A command to take a Reaction costs the caster's Reaction. Every cast and command goes through apply().
import assert from "node:assert/strict";
import { test } from "node:test";
import { SPELLS } from "../src/content/index.js";
import { lintEntry } from "../src/content/schema.js";
import { readEntry } from "../src/content/reader.js";
import { durationAt } from "../src/effects.js";
import { apply, current, ownerOf, commandedNow } from "../src/engine.js";
import { autoPlays, brainMode } from "../src/ai.js";
import { view, viewEvents } from "../src/view.js";
import { newGame } from "../src/scenario.js";

const DM = { role: "dm", userId: "dm" };
const PAT = { role: "player", userId: "pat" };
const SAM = { role: "player", userId: "sam" };
const ok = (r) => { assert.ok(r.ok, r.error); return r; };
const no = (r, re) => { assert.equal(r.ok, false, "should be refused"); assert.match(r.error, re); };
const STANDING = "acts and moves as it likes, focusing on protecting itself";

function field() {
  const s = newGame(5);
  for (const id of Object.keys(s.entities)) if (s.entities[id].side !== "party") delete s.entities[id];
  for (const k of Object.keys(s.map.levels[0].tiles)) s.map.levels[0].tiles[k] = { t: "grass" };
  s.encounter = null; s.settings.autoEngage = false;
  for (const [id, q, r] of [["wizard", 0, 0], ["fighter", -2, 0], ["rogue", -4, 4], ["cleric", -1, 1]]) ok(apply(s, { type: "place", actor: id, to: { q, r } }, DM));
  const slots = { 1: 4, 2: 3, 3: 3, 4: 3, 5: 2, 6: 1, 7: 1, 8: 2, 9: 1 };
  for (const id of ["wizard", "cleric"]) Object.assign(s.entities[id], { slots: { ...slots }, slotsMax: { ...slots } });
  for (const e of Object.values(s.entities)) e.hp = e.maxHp = 300;
  s.entities.wizard.owner = "pat"; s.entities.wizard.ownerName = "Pat";
  s.entities.wizard.spells.push("dominate-monster", "dominate-person", "dominate-beast");
  return s;
}
const spawn = (s, q, r, monster = "goblin-warrior", name = undefined) => { const e = s.entities[ok(apply(s, { type: "spawn", monster, at: { q, r }, ...(name ? { name } : {}) }, DM)).events[0].id]; e.hp = e.maxHp = 300; return e; };
const fight = (s) => ok(apply(s, { type: "startEncounter", center: { q: 0, r: 0 }, radius: 12 }, DM));
const turnOf = (s, id) => { for (let i = 0; i < 60 && current(s) !== id; i++) ok(apply(s, { type: "endTurn", actor: current(s) }, DM)); assert.equal(current(s), id); };
const fails = (e) => { e.saveBonus = { wis: -30 }; };
const passes = (e) => { e.saveBonus = { wis: 40 }; };
const dominated = (s, spell = "dominate-monster", target = {}) => {
  const s0 = s ?? field(), g = target.e ?? spawn(s0, 3, 0);
  fails(g);
  fight(s0); turnOf(s0, "wizard");
  const r = ok(apply(s0, { type: "cast", actor: "wizard", spell, target: g.id }, PAT));
  return { s: s0, g, r };
};
const manuals = (r) => r.events.filter((e) => e.type === "manual").map((e) => e.text);

// ---------- the data ----------

test("the three spells carry `dominate` on their Charmed step, lint clean, read back with the bond, and stay assist", () => {
  for (const id of ["dominate-beast", "dominate-person", "dominate-monster"]) {
    const d = SPELLS[id].def;
    assert.equal(d.effects[0].onFail[0].dominate, true, id);
    assert.deepEqual(lintEntry("spells", d, { strict: false }), [], id);
    const said = JSON.stringify(readEntry("spell", d, {}));
    assert.match(said, /bonded to the caster/, id);
    assert.equal(d.tier, "assist", id);
    assert.equal(d.checked, true, id);
  }
});

test("`dominate` is for the Charmed step of a spell that lasts, with an ending, and nothing else", () => {
  const d = SPELLS["dominate-person"].def;
  const lint = (effects, over = {}) => lintEntry("spells", { ...structuredClone(d), effects, ...over }, { strict: false }).join(" | ");
  const save = (step) => [{ save: "wis", onFail: [step] }];
  assert.equal(lint(save({ condition: "charmed", ends: { on: "save", save: "wis", at: "damaged" }, dominate: true })), "");
  assert.match(lint(save({ condition: "frightened", ends: { on: "save", save: "wis", at: "damaged" }, dominate: true })), /`dominate` is true, on the Charmed/);
  assert.match(lint(save({ condition: "charmed", dominate: true })), /`dominate` is true, on the Charmed/, "no ending");
  assert.match(lint(save({ condition: "charmed", ends: { on: "save", save: "wis", at: "damaged" }, dominate: false })), /`dominate` is true/);
  assert.match(lint(save({ condition: "charmed", ends: { on: "save", save: "wis", at: "damaged" }, dominate: true }), { duration: "instant", concentration: false }), /`dominate`/, "a spell that does not last");
  assert.match(lint([{ damage: "1d6", type: "fire", dominate: true }]), /`dominate`/, "not a condition step");
});

test("Dominate Person's higher slots: 10 minutes at 6, 1 hour at 7, 8 hours at 8 and 9; Beast and Monster as before", () => {
  const p = SPELLS["dominate-person"].def, b = SPELLS["dominate-beast"].def, m = SPELLS["dominate-monster"].def;
  assert.deepEqual([5, 6, 7, 8, 9].map((l) => durationAt(p, l)), ["1 minute", "10 minutes", "1 hour", "8 hours", "8 hours"]);
  assert.deepEqual([4, 5, 6, 7, 8].map((l) => durationAt(b, l)), ["1 minute", "10 minutes", "1 hour", "8 hours", "8 hours"]);
  assert.deepEqual([8, 9].map((l) => durationAt(m, l)), ["1 hour", "8 hours"]);
  for (const [slot, want] of [[5, "1 minute"], [6, "10 minutes"], [7, "1 hour"], [8, "8 hours"], [9, "8 hours"]]) {
    const s = field(); Object.assign(s.entities.wizard.slots, { 5: 2, 6: 1, 7: 1, 8: 1, 9: 1 });
    const t = spawn(s, 3, 0, "bandit"); fails(t);
    fight(s); turnOf(s, "wizard");
    ok(apply(s, { type: "cast", actor: "wizard", spell: "dominate-person", target: t.id, slot }, PAT));
    assert.equal(s.effects.find((x) => x.name === "Dominate Person").lasts, want, `slot ${slot}`);
  }
});

// ---------- the bond ----------

test("a failed save bonds the creature to the caster: orders command, no range, free command, its own turn, on its own side", () => {
  const { s, g, r } = dominated(null, "dominate-monster");
  assert.ok(g.cond.charmed, "charmed as before");
  assert.deepEqual(g.bond, { to: "wizard", kind: "pet", source: "dominate-monster", fx: s.effects[0].id, turn: "own", orders: "command", at0: "dies", ends: [], dominated: true, cost: "free", lapse: "foe", standing: STANDING, commanded: null, auto: false });
  assert.equal(g.bond.range, undefined, "no command range");
  assert.equal(g.side, "foe", "it keeps its side");
  assert.ok(!g.owner);
  assert.ok(r.events.some((e) => e.type === "bonded" && e.id === g.id && e.to === "wizard"));
  assert.ok(manuals(r).some((t) => /bonded to Tavin while Dominate Monster holds it charmed/.test(t)), "the DM is told what the engine did and did not change");
  assert.equal(s.effects[0].parts.find((p) => p.target === g.id).dominate, "bonded");
  assert.ok(s.encounter.order.some((o) => o.id === g.id && !o.after && !o.before), "its own place in the order");
});

test("a save that succeeds bonds nothing", () => {
  const s = field(), g = spawn(s, 3, 0); passes(g);
  fight(s); turnOf(s, "wizard");
  ok(apply(s, { type: "cast", actor: "wizard", spell: "dominate-monster", target: g.id }, PAT));
  assert.equal(g.bond, undefined); assert.equal(g.cond.charmed, undefined);
});

test("a creature immune to being Charmed is not bonded (no part, no mark)", () => {
  const s = field(), g = spawn(s, 3, 0); fails(g); g.conditionImmune = ["charmed"];
  fight(s); turnOf(s, "wizard");
  ok(apply(s, { type: "cast", actor: "wizard", spell: "dominate-monster", target: g.id }, PAT));
  assert.equal(g.bond, undefined);
  assert.ok(!s.effects.some((fx) => fx.parts.some((p) => p.dominate)));
});

test("when the fight is over the bond stays with the spell, and the caster commands at any time", () => {
  const { s, g } = dominated();
  ok(apply(s, { type: "endEncounter" }, DM));
  assert.equal(s.encounter, null);
  assert.equal(g.bond.to, "wizard");
  ok(apply(s, { type: "command", actor: "wizard", ids: [g.id], order: "stand guard" }, PAT));
  assert.equal(g.bond.standing, "stand guard");
});

// ---------- commands ----------

test("a command costs no action, is given on the caster's turn, and puts the creature's next turn in the caster's player's hands", () => {
  const { s, g } = dominated();
  const before = structuredClone(s.encounter.budget);
  const r = ok(apply(s, { type: "command", actor: "wizard", ids: [g.id], order: "attack the cleric" }, PAT));
  assert.deepEqual(s.encounter.budget, before, "no Bonus Action, no action");
  assert.equal(g.bond.standing, "attack the cleric");
  assert.ok(r.events.some((e) => e.type === "commanded" && e.ids[0] === g.id && e.order === "attack the cleric"));
  assert.equal(ownerOf(s, g), null, "before its turn it is the DM's");
  turnOf(s, g.id);
  assert.ok(commandedNow(s, g));
  assert.equal(ownerOf(s, g), "pat", "on the turn commanded, the caster's player's");
  assert.equal(brainMode(s, g), "player");
  ok(apply(s, { type: "move", actor: g.id, to: { q: 2, r: 0 } }, PAT));
  no(apply(s, { type: "move", actor: g.id, to: { q: 3, r: 0 } }, SAM), /isn't yours/);
  ok(apply(s, { type: "endTurn", actor: g.id }, PAT));
});

test("a command off the caster's own turn is refused and changes nothing", () => {
  const { s, g } = dominated();
  ok(apply(s, { type: "endTurn", actor: "wizard" }, PAT));
  const before = JSON.stringify(s);
  no(apply(s, { type: "command", actor: "wizard", ids: [g.id], order: "attack" }, PAT), /on its own turn/);
  assert.equal(JSON.stringify(s), before);
});

test("an unconscious caster commands nothing", () => {
  const { s, g } = dominated();
  s.entities.wizard.cond.unconscious = { source: null };
  const before = JSON.stringify(s);
  no(apply(s, { type: "command", actor: "wizard", ids: [g.id], order: "attack" }, DM), /unconscious/);
  assert.equal(JSON.stringify(s), before);
});

test("with no command it is the DM's: not played by the engine, not locked to the Dodge action", () => {
  const { s, g } = dominated();
  assert.equal(ownerOf(s, g), null);
  turnOf(s, g.id);
  assert.equal(brainMode(s, g), "dm");
  assert.equal(autoPlays(s, g.id), false);
  ok(apply(s, { type: "attack", actor: g.id, target: "fighter", attack: "shortbow" }, DM));        // no lock: a creature with no command to follow takes only the Dodge action
  no(apply(s, { type: "attack", actor: g.id, target: "fighter", attack: "shortbow" }, PAT), /isn't yours/);
});

test("an order stands until it is changed; `order: null` goes back to its own ways; a command with no order is for one turn", () => {
  const { s, g } = dominated();
  ok(apply(s, { type: "command", actor: "wizard", ids: [g.id], order: "hold the bridge" }, PAT));
  assert.equal(g.bond.standing, "hold the bridge");
  ok(apply(s, { type: "command", actor: "wizard", ids: [g.id] }, PAT));
  assert.equal(g.bond.standing, "hold the bridge", "no order: the one that stands stays");
  ok(apply(s, { type: "command", actor: "wizard", ids: [g.id], order: null }, PAT));
  assert.equal(g.bond.standing, STANDING, "never the Dodge: it acts as it likes");
  assert.equal(brainMode(s, g), "dm");
});

test("a command to take a Reaction spends the caster's Reaction and the creature's, and tells the DM", () => {
  const { s, g } = dominated();
  const r = ok(apply(s, { type: "command", actor: "wizard", ids: [g.id], reaction: true }, PAT));
  assert.equal(s.entities.wizard.reactionUsed, true);
  assert.equal(g.reactionUsed, true);
  assert.ok(r.events.some((e) => e.type === "commanded" && e.reaction === true));
  assert.ok(manuals(r).some((t) => /spends its Reaction to command Goblin Warrior 1 to take a Reaction/.test(t)));
  assert.equal(g.bond.commanded, null, "it is no order for its turn");
  no(apply(s, { type: "command", actor: "wizard", ids: [g.id], reaction: true }, PAT), /no Reaction left/);
});

test("a Reaction command is refused whole: spent Reaction, an order with it, not a fight, not a dominated creature", () => {
  const { s, g } = dominated();
  const same = (f) => { const before = JSON.stringify(s); f(); assert.equal(JSON.stringify(s), before); };
  g.reactionUsed = true;      // the DM is refused for it; a player is not, as whether a foe has its Reaction is not the party's to know (#1703: dominate-turn.test.js)
  same(() => no(apply(s, { type: "command", actor: "wizard", ids: [g.id], reaction: true }, DM), /Goblin Warrior 1 has no Reaction left/));
  g.reactionUsed = false;
  same(() => no(apply(s, { type: "command", actor: "wizard", ids: [g.id], reaction: true, order: "x" }, PAT), /no order/));
  same(() => no(apply(s, { type: "command", actor: "wizard", ids: [g.id], reaction: "yes" }, PAT), /reaction: true/));
  const zom = spawn(s, 5, 0, "zombie");
  Object.assign(zom, { bond: { to: "wizard", kind: "undead", fx: null, turn: "own", orders: "command", at0: "dies", ends: [], commanded: null, auto: false } });
  same(() => no(apply(s, { type: "command", actor: "wizard", ids: [zom.id], reaction: true }, DM), /Only a creature a Dominate spell holds/));
  ok(apply(s, { type: "endEncounter" }, DM));
  same(() => no(apply(s, { type: "command", actor: "wizard", ids: [g.id], reaction: true }, PAT), /Reaction is taken in a fight/));
});

// ---------- the bond ends with the charm, and leaves nothing behind ----------

test("a save on damage that succeeds frees it: no bond, no command, no order, the same side, the DM told", () => {
  const { s, g } = dominated();
  ok(apply(s, { type: "command", actor: "wizard", ids: [g.id], order: "attack" }, PAT));
  passes(g);
  const r = ok(apply(s, { type: "harm", actor: g.id, amount: 3 }, DM));
  assert.equal(g.bond, undefined);
  assert.equal(g.cond.charmed, undefined);
  assert.equal(g.side, "foe");
  assert.ok(r.events.some((e) => e.type === "unbonded" && e.id === g.id && e.from === "wizard" && e.why === "freed"));
  assert.ok(manuals(r).some((t) => /is free of Tavin's control/.test(t)));
  assert.equal(s.effects.length, 0);
  turnOf(s, g.id);
  assert.equal(ownerOf(s, g), null);
  assert.equal(autoPlays(s, g.id), true, "the engine's own foe again");
});

test("a save on damage that fails keeps the bond", () => {
  const { s, g } = dominated();
  ok(apply(s, { type: "harm", actor: g.id, amount: 3 }, DM));
  assert.ok(g.bond?.dominated);
});

test("the spell ending (the caster's Concentration lost, or ended by hand) frees it, mid-turn commands and all", () => {
  for (const how of ["endEffect", "concentration"]) {
    const { s, g } = dominated();
    ok(apply(s, { type: "command", actor: "wizard", ids: [g.id], order: "attack" }, PAT));
    turnOf(s, g.id);
    assert.equal(ownerOf(s, g), "pat");
    if (how === "endEffect") ok(apply(s, { type: "endEffect", actor: "wizard", effect: s.effects[0].id }, PAT));
    else { s.entities.wizard.saveBonus = { con: -40 }; ok(apply(s, { type: "harm", actor: "wizard", amount: 5 }, DM)); }
    assert.equal(g.bond, undefined, how);
    assert.equal(g.cond.charmed, undefined, how);
    assert.equal(ownerOf(s, g), null, how);
    assert.equal(s.effects.length, 0, how);
  }
});

test("the caster dying frees it", () => {
  const { s, g } = dominated();
  ok(apply(s, { type: "harm", actor: "wizard", amount: 5000 }, DM));
  assert.equal(g.bond, undefined);
  assert.equal(g.side, "foe");
});

test("a dominated creature that dies keeps no turn and the bond goes with the spell", () => {
  const { s, g } = dominated();
  ok(apply(s, { type: "harm", actor: g.id, amount: 5000 }, DM));
  assert.equal(g.dead, true);
  no(apply(s, { type: "command", actor: "wizard", ids: [g.id], order: "x" }, PAT), /dead/);
});

test("Dominate Person bonds a Humanoid, and not a Beast (the spell does nothing to it)", () => {
  const s = field(), h = spawn(s, 3, 0, "bandit"), w = spawn(s, 4, 1, "wolf"); fails(h); fails(w);
  fight(s); turnOf(s, "wizard");
  ok(apply(s, { type: "cast", actor: "wizard", spell: "dominate-person", target: w.id, slot: 5 }, PAT));
  assert.equal(w.bond, undefined);
  turnOf(s, "fighter"); turnOf(s, "wizard");
  ok(apply(s, { type: "cast", actor: "wizard", spell: "dominate-person", target: h.id, slot: 5 }, PAT));
  assert.equal(h.bond?.source, "dominate-person");
});

test("a second Dominate by the same caster on another creature frees the first (Concentration moves)", () => {
  const s = field(), a = spawn(s, 3, 0, "goblin-warrior", "Ann"), b = spawn(s, 4, 1, "goblin-warrior", "Bob"); fails(a); fails(b);
  fight(s); turnOf(s, "wizard");
  ok(apply(s, { type: "cast", actor: "wizard", spell: "dominate-monster", target: a.id, slot: 8 }, PAT));
  assert.ok(a.bond);
  turnOf(s, "fighter"); turnOf(s, "wizard");
  ok(apply(s, { type: "cast", actor: "wizard", spell: "dominate-monster", target: b.id, slot: 8 }, PAT));
  assert.equal(a.bond, undefined, "the first is free");
  assert.equal(b.bond?.to, "wizard");
});

// ---------- what the engine hands over ----------

test("a player's character is charmed, not bonded: the player plays it, the DM is told", () => {
  const s = field(); const f = s.entities.fighter; f.owner = "sam"; f.ownerName = "Sam"; fails(f);
  s.entities.cleric.spells.push("dominate-monster");
  s.entities.wizard.side = "foe"; delete s.entities.wizard.owner;       // a villain wizard
  fight(s); turnOf(s, "wizard");
  const r = ok(apply(s, { type: "cast", actor: "wizard", spell: "dominate-monster", target: "fighter" }, DM));
  assert.ok(f.cond.charmed);
  assert.equal(f.bond, undefined);
  assert.ok(manuals(r).some((t) => /is a player's character, who plays it/.test(t)));
  assert.ok(!s.effects[0].parts.some((p) => p.dominate), "the mark is not left on a creature of the party");
});

test("a creature that is already someone's companion is charmed, not bonded", () => {
  const s = field(), g = spawn(s, 3, 0), z = spawn(s, 6, 6, "zombie"); fails(g);
  ok(apply(s, { type: "bond", actor: g.id, to: z.id }, DM));
  fight(s); turnOf(s, "wizard");
  const r = ok(apply(s, { type: "cast", actor: "wizard", spell: "dominate-monster", target: g.id }, PAT));
  assert.equal(g.bond.to, z.id);
  assert.ok(manuals(r).some((t) => /already Zombie's companion/.test(t) || /already .*'s companion/.test(t)));
});

test("a caster that is a companion itself cannot own one: the engine hands it over", () => {
  const s = field(), g = spawn(s, 3, 0), mage = spawn(s, 6, 6, "mage", "Hexer"), zom = spawn(s, 7, 6, "zombie"); fails(g);
  ok(apply(s, { type: "bond", actor: mage.id, to: zom.id }, DM));
  Object.assign(mage, { spells: ["dominate-monster"], slots: { 8: 1 }, slotsMax: { 8: 1 } });
  fight(s); turnOf(s, mage.id);
  const r = ok(apply(s, { type: "cast", actor: mage.id, spell: "dominate-monster", target: g.id }, DM));
  assert.ok(g.cond.charmed);
  assert.equal(g.bond, undefined);
  assert.ok(manuals(r).some((t) => /is a companion itself/.test(t)));
});

// ---------- what players are sent ----------

test("a creature the party does not know of that is dominated by a foe: players are told nothing of the bond, the order or the command", () => {
  const s = field();
  s.entities.wizard.side = "foe"; delete s.entities.wizard.owner;       // the caster is the DM's
  const g = spawn(s, 4, 4); fails(g); g.hidden = true;
  fight(s); turnOf(s, "wizard");
  ok(apply(s, { type: "cast", actor: "wizard", spell: "dominate-monster", target: g.id }, DM));
  assert.ok(g.bond?.dominated);
  const r = ok(apply(s, { type: "command", actor: "wizard", ids: [g.id], order: "ambush them at the ford" }, DM));
  const told = JSON.stringify(viewEvents(r.events, s, PAT));
  assert.doesNotMatch(told, /ambush|commanded|bonded/);
  const v = JSON.stringify(view(s, PAT));
  assert.doesNotMatch(v, /ambush them|dominated|"bond"/);
});

test("a foe the party's caster dominates: the party is not sent its bond, its standing order or the master's id on the foe's record", () => {
  const { s, g } = dominated();
  ok(apply(s, { type: "command", actor: "wizard", ids: [g.id], order: "attack the cleric" }, PAT));
  const mine = JSON.stringify(view(s, PAT)), other = JSON.stringify(view(s, SAM));
  for (const v of [mine, other]) {
    assert.doesNotMatch(v, /"dominated"|"standing"|"lapse"|acts and moves as it likes/);
  }
});

test("a party caster and a foe it dominates: no `manual` note of the bond or the Reaction command, no `commanded` event and no order text is sent to either player", () => {
  const { s, g, r: cast } = dominated();
  const cmd = ok(apply(s, { type: "command", actor: "wizard", ids: [g.id], order: "drive them off the ford" }, PAT));
  const rxn = ok(apply(s, { type: "command", actor: "wizard", ids: [g.id], reaction: true }, PAT));
  const all = [...cast.events, ...cmd.events, ...rxn.events];
  assert.ok(manuals({ events: all }).some((x) => /is bonded to Tavin/.test(x)), "the engine did say it, to the DM");
  assert.ok(manuals(rxn).some((x) => /spends its Reaction to command/.test(x)), "and the Reaction note");
  assert.ok(all.some((e) => e.type === "commanded" && e.order === "drive them off the ford"), "and the command event");
  for (const [who, viewer] of [["pat", PAT], ["sam", SAM]]) {
    const told = viewEvents(all, s, viewer);
    assert.deepEqual(told.filter((e) => e.type === "manual" && /is bonded to|spends its Reaction|Dominate Monster holds it charmed|commands? .* to take a Reaction/.test(e.text ?? "")), [], `${who}: no manual note of the bond or the Reaction command`);
    assert.deepEqual(told.filter((e) => e.type === "commanded"), [], `${who}: no commanded event (a foe's id is not the party's)`);
    assert.doesNotMatch(JSON.stringify(told), /drive them off the ford/, `${who}: no order text`);
  }
});
