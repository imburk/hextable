// #1494 (DEBT T256 (1)): a strike at a wall (engine/hitspells.js `strikeWall`) reads SRD Unseen Attackers and Targets as an attack at a creature does (rolls.js `rollMode`, by sight.js `sees`): an attacker that cannot see
// the panel it strikes (in darkness without Darkvision, behind something, in heavy obscurement) has Disadvantage, with the reason told ("target in darkness"). The panel is seen if the attacker sees it in any hex the struck
// segment touches. Blinded is the condition's own Disadvantage (modifiers.js), not said twice. A light a creature the party does not know of carries is left out of the roll as the rest of what such a creature changes is
// (the attacker the party knows of: `wallGlow`; one it does not know of: `wallLost`'s `odd`): the roll is the one of the table with nobody there, and the DM alone is told.
// The twins are in packages/server/test/twin-wall-strike.test.js.
import assert from "node:assert/strict";
import { test } from "node:test";
import { apply } from "../src/engine.js";
import { newGame } from "../src/scenario.js";
import { view, viewEvents, viewPrompt } from "../src/view.js";
import { unknown } from "../src/vision.js";

const DM = { role: "dm", userId: "dm" }, PAT = { role: "player", userId: "pat" };
const must = (s, a) => { const r = apply(s, a, DM); assert.ok(r.ok, `${a.type}: ${r.error}`); return r; };
const byName = (s, name) => Object.values(s.entities).find((e) => e.name === name);
const WHO = ["alive", "dead", "nobody"];
const TORCH = { bright: 20, dim: 20 };
const att = (r) => r.events.find((e) => e.type === "attack");
const notes = (r) => r.events.filter((e) => e.type === "manual").map((e) => e.text);
const told = (r) => notes(r).filter((t) => /Lurker/.test(t));

// Open grass, a Wall of Stone down x = 20 feet (its panels' Armor Class put down so that any roll but a 1 hits), the fighter at 3,0 beside it with a javelin that is made at nothing farther than its normal range, and the
// level's light as `light`. The fighter has no Darkvision and no light unless `setup` gives it.
function field({ light = "bright", setup } = {}) {
  const s = newGame(5);
  for (const id of Object.keys(s.entities)) if (s.entities[id].side !== "party") delete s.entities[id];
  for (const k of Object.keys(s.map.levels[0].tiles)) s.map.levels[0].tiles[k] = { t: "grass" };
  s.map.walls = []; s.map.objects = [];
  must(s, { type: "setting", key: "autoEngage", value: false });
  [["wizard", 0, 0], ["fighter", 3, 0], ["rogue", -4, 4], ["cleric", -1, 1]].forEach(([id, q, r]) => must(s, { type: "place", actor: id, to: { q, r } }));
  Object.assign(s.entities.wizard, { slots: { 5: 3 }, slotsMax: { 5: 3 } });
  s.entities.wizard.spells.push("wall-of-stone");
  must(s, { type: "cast", actor: "wizard", spell: "wall-of-stone", slot: 5, hex: { q: 4, r: 0 } });
  for (const w of s.map.walls) if (Number.isInteger(w.ac)) w.ac = -100;
  [["wizard", -6, -2], ["fighter", 3, 0], ["rogue", -6, 2], ["cleric", -6, 4]].forEach(([id, q, r]) => must(s, { type: "place", actor: id, to: { q, r } }));
  s.map.levels[0].light = light;
  const f = s.entities.fighter;
  f.senses = {}; delete f.light;
  Object.assign(f.attacks.find((x) => x.id === "javelin-thrown"), { bonus: 100, damage: "+7" });
  setup?.(s, f);
  return s;
}
const strike = (s, actor = "fighter", attack = "javelin-thrown") => { const r = apply(s, { type: "hitWall", actor, at: { x: 20, y: 1 }, attack }, DM); assert.ok(r.ok, r.error); return r; };
const look = (r) => { const a = att(r); return [a.mode, a.rolls.length, a.why]; };

test("an archer in the dark that cannot see the panel it strikes has Disadvantage: two d20s, the lower kept, and the reason told", () => {
  const r = strike(field({ light: "dark" })), a = att(r);
  assert.deepEqual(look(r), ["dis", 2, ["target in darkness"]]);
  assert.equal(a.nat, Math.min(...a.rolls), "the lower die is kept");
});

test("a lit panel: one d20, nothing said", () => {
  assert.deepEqual(look(strike(field({ light: "bright" }))), ["normal", 1, []]);
});

test("what lets the attacker see the panel gives no Disadvantage: Darkvision, a light it carries, Dim Light", () => {
  assert.deepEqual(look(strike(field({ light: "dark", setup: (s, f) => { f.senses = { darkvision: 60 }; } }))), ["normal", 1, []], "Darkvision sees Darkness as Dim Light");
  assert.deepEqual(look(strike(field({ light: "dark", setup: (s, f) => { f.light = TORCH; } }))), ["normal", 1, []], "a torch");
  assert.deepEqual(look(strike(field({ light: "dim" }))), ["normal", 1, []], "Dim Light is seen, as a Lightly Obscured space is");
});

test("a panel in a Heavily Obscured space (a Fog Cloud over it) cannot be seen: Disadvantage, the reason told", () => {
  const s = field({ light: "bright", setup: (s_) => { Object.assign(s_.entities.cleric, { slots: { 1: 3 }, slotsMax: { 1: 3 } }); s_.entities.cleric.spells.push("fog-cloud"); } });
  must(s, { type: "cast", actor: "cleric", spell: "fog-cloud", slot: 1, hex: { q: 4, r: 0 } });
  assert.deepEqual(look(strike(s)), ["dis", 2, ["target heavily obscured"]]);
});

test("a Blinded attacker has the condition's Disadvantage once, and no reason of the light", () => {
  const r = strike(field({ light: "dark", setup: (s, f) => { f.cond.blinded = {}; } }));
  const [mode, rolls, why] = look(r);
  assert.equal(mode, "dis"); assert.equal(rolls, 2);
  assert.ok(why.length === 1 && !why.some((x) => /^target /.test(x)), JSON.stringify(why));
});

test("a melee weapon is read as a ranged one is: the panel is in reach and the dark gives Disadvantage; a wall with no Armor Class too", () => {
  const dark = field({ light: "dark" });
  assert.deepEqual(look(strike(dark, "fighter", "longsword")), ["dis", 2, ["target in darkness"]]);
  const bare = field({ light: "dark", setup: (s) => { for (const w of s.map.walls) { delete w.hp; delete w.ac; delete w.maxHp; } } });
  assert.deepEqual(look(strike(bare, "fighter", "longsword")), ["dis", 2, ["target in darkness"]], "a wall of the DM's with no hit points: the roll is made and told, the DM judges it");
});

// ---- a creature the party does not know of that carries a light ----
// Lurker is a goblin the DM hid, beside the panel at 3,1 with a torch, put in once the fight is on. The party does not know of it, so the roll is the one of the table with nobody there (dark: Disadvantage); the real
// state lights the panel, and the DM alone is told what the rules give.
function lit(who, { attacker = "fighter", fight = false } = {}) {
  const s = field({ light: "dark" });
  let id = attacker;
  if (attacker === "Archer") {
    must(s, { type: "spawn", monster: "goblin-warrior", at: { q: 0, r: 0 }, name: "Archer" });
    const a = byName(s, "Archer"); Object.assign(a, { side: "foe", senses: {} }); id = a.id; a.hidden = true;
    assert.ok(unknown(s, a), "the party does not know of the attacker");
  }
  if (fight) must(s, { type: "startEncounter", center: { q: 0, r: 0 }, radius: 7 });
  must(s, { type: "spawn", monster: "goblin-warrior", at: { q: -9, r: 0 }, name: "Lurker", hidden: true });
  const l = byName(s, "Lurker");
  Object.assign(l, { pos: { q: 3, r: 1, z: 0 }, side: "wild", light: TORCH });
  if (who === "dead") { l.hp = 0; l.dead = true; }
  if (who === "nobody") delete s.entities[l.id];
  else assert.ok(unknown(s, l), "the party does not know of the creature");
  return { s, id, r: strike(s, id, attacker === "Archer" ? "shortbow" : "javelin-thrown") };
}
const sent = (s, r) => JSON.stringify({ events: viewEvents(r.events, s, PAT), rng: s.rng });

for (const attacker of ["fighter", "Archer"]) test(`a light a creature the party does not know of carries (${attacker === "fighter" ? "the attacker is the party's" : "the attacker is one the party does not know of"}): rolled as with nobody there, and the DM alone is told`, () => {
  const none = lit("nobody", { attacker });
  assert.deepEqual(look(none.r), ["dis", 2, ["target in darkness"]], "the table with nobody there");
  for (const who of ["alive", "dead"]) {
    const { s, id, r } = lit(who, { attacker });
    assert.equal(JSON.stringify(att(r)), JSON.stringify(att(none.r)), `${who}: the roll`);
    assert.deepEqual(s.rng, none.s.rng, `${who}: the same dice`);
    assert.equal(sent(s, r), sent(none.s, none.r), `${who}: what Pat is sent`);
    assert.ok(r.events.filter((e) => e.type === "manual").every((e) => e.partial === true), "what the DM is told is for the DM alone");
    const t = told(r);
    assert.equal(t.length, 1, `${who}: ${JSON.stringify(t)}`);
    assert.match(t[0], /with (the light of )?Lurker counted|with the light of Lurker counted/, t[0]);
    assert.match(t[0], /two d20s/);
    assert.ok(id);
  }
  assert.deepEqual(told(none.r), []);
});

test("the same torch carried by a creature the party sees lights the panel: one d20", () => {
  const s = field({ light: "dark" });
  must(s, { type: "spawn", monster: "goblin-warrior", at: { q: 3, r: 1 }, name: "Lurker" });
  Object.assign(byName(s, "Lurker"), { side: "party", light: TORCH });
  assert.ok(!unknown(s, byName(s, "Lurker")));
  assert.deepEqual(look(strike(s)), ["normal", 1, []]);
  assert.deepEqual(told(strike(s)), []);
});

// ---- (2) DEBT T256 (2): what players are told of a strike at a panel none of them is sent ----
// A creature the party sees (a lit archer) shooting a panel in no hex the party is sent was sent whether the shot hit and for how much. It is told as an attack at a creature the party cannot see is: not at all
// (hitspells.js `wallHush`, view-events.js reading `unseen`). The party's own strike is told, and so is a strike at a panel the party is sent.
function lone(sight) {
  const s = field({ light: "dark" });
  if (sight === "light") { must(s, { type: "setting", key: "sight", value: "light" }); delete s.map.seen; }
  must(s, { type: "spawn", monster: "goblin-warrior", at: { q: 0, r: 0 }, name: "Archer" });
  Object.assign(byName(s, "Archer"), { side: "foe", senses: {}, light: { bright: 5, dim: 5 } });
  return s;
}
const toldPat = (s, r) => viewEvents(r.events, s, PAT).filter((e) => e.type === "attack" || (e.type === "note" && /the wall/.test(e.text)));
test("a lit archer's strike at a panel in no hex the party is sent is not told to players; the DM is told, and the party's own strike is", () => {
  const s = lone("light"), a = byName(s, "Archer");
  assert.ok(!unknown(s, a), "the party sees the archer");
  const r = strike(s, a.id, "shortbow");
  assert.ok(att(r).wall, "the DM is sent the roll");
  assert.deepEqual(toldPat(s, r), [], "players are told nothing of the shot");
  const mine = lone("light"), rm = strike(mine, "fighter");
  assert.equal(toldPat(mine, rm).filter((e) => e.type === "attack").length, 1, "the party's own strike is told");
});
test("the same strike at a panel the party is sent is told, as before", () => {
  const s = lone("rooms"), a = byName(s, "Archer"), r = strike(s, a.id, "shortbow");
  assert.equal(toldPat(s, r).filter((e) => e.type === "attack").length, 1);
  assert.ok(toldPat(s, r).some((e) => e.type === "note"), "and the damage");
});

// ---- #1495 (DEBT T258 (2)): what the attack roll of such a strike ends ----
// The roll ends a Sanctuary on the attacker (`endWards`) and an Invisibility (`endActs`), each with an `effectEnd` that names no actor and says "Archer made an attack roll": players were sent it while the attack was
// dropped. `wallHush` marks what the roll itself ended or spent (`effectEnd`, `condEnd`, `inspired`, up to the map's change) as `hush`, which view-events.js sends no player. The effect is the party's own (the cleric
// cast it), so it is gone from `effects` in the view: the state says so, with no event. Everything else is told as it was: a hider's `unhidden`, and what the fall of a destroyed panel shows (`region`, who joins a fight).
// The twin is in packages/server/test/twin-wall-strike.test.js.
function warded(sight, spell, setup) {
  const s = lone(sight), a = byName(s, "Archer"), c = s.entities.cleric;
  c.spells.push(spell);
  Object.assign(c, { slots: { 1: 3, 2: 3 }, slotsMax: { 1: 3, 2: 3 }, senses: {} });
  delete c.light;
  setup?.(s, a, c);
  must(s, { type: "place", actor: "cleric", to: { q: -1, r: 1 } });
  must(s, { type: "cast", actor: "cleric", spell, slot: spell === "sanctuary" ? 1 : 2, target: a.id });
  assert.ok(!unknown(s, a), "the party sees the archer");
  return { s, a };
}
const fxSent = (s, name) => view(s, PAT).effects.some((fx) => fx.name === name);
test("Sanctuary on a lit archer that strikes a panel in no hex the party is sent: the DM is told the ward ended and why, players are sent no event; the ward is gone from their view", () => {
  const { s, a } = warded("light", "sanctuary");
  assert.ok(fxSent(s, "Sanctuary"), "players are sent the cleric's own ward");
  const r = strike(s, a.id, "shortbow"), ended = r.events.filter((e) => e.type === "effectEnd");
  assert.ok(att(r).wall, "the roll was made");
  assert.deepEqual(ended.map((e) => [e.name, e.why, e.hush]), [["Sanctuary", "Archer made an attack roll", true]], "the DM's event, marked");
  assert.deepEqual(viewEvents(r.events, s, DM), r.events, "the DM is sent everything");
  assert.deepEqual(viewEvents(r.events, s, PAT), [], "players are sent nothing of the roll or of what it ended");
  assert.ok(!fxSent(s, "Sanctuary"), "the state says the ward is gone");
  assert.ok(r.events.filter((e) => e.type === "manual").every((e) => e.partial === true && e.hush === undefined), "the DM's own notes are left as they were");
});
test("the same strike at a panel the party is sent tells players the ward ended, and why, as before", () => {
  const { s, a } = warded("rooms", "sanctuary");
  const r = strike(s, a.id, "shortbow"), pat = viewEvents(r.events, s, PAT);
  assert.ok(r.events.every((e) => e.hush === undefined && e.unseen === undefined), "nothing is marked");
  assert.deepEqual(pat.filter((e) => e.type === "effectEnd").map((e) => [e.name, e.why, e.targets]), [["Sanctuary", "Archer made an attack roll", [a.id]]]);
  assert.equal(pat.filter((e) => e.type === "attack").length, 1);
});
test("the party's own strike at such a panel is told in full, its ward's end included", () => {
  const s = lone("light"), c = s.entities.cleric;
  c.spells.push("sanctuary"); Object.assign(c, { slots: { 1: 3 }, slotsMax: { 1: 3 } });
  must(s, { type: "place", actor: "cleric", to: { q: 2, r: 0 } });
  must(s, { type: "cast", actor: "cleric", spell: "sanctuary", slot: 1, target: "fighter" });
  const r = strike(s, "fighter"), pat = viewEvents(r.events, s, PAT);
  assert.ok(r.events.every((e) => e.hush === undefined), "nothing is marked");
  assert.deepEqual(pat.filter((e) => e.type === "effectEnd").map((e) => [e.name, e.why]), [["Sanctuary", `${s.entities.fighter.name} made an attack roll`]]);
  assert.equal(pat.filter((e) => e.type === "attack").length, 1);
});
// Invisibility ends after the roll (`endActs`), with the condition's own `condEnd`. The party sees the Invisible archer by the cleric's Truesight of 5 feet, which does not reach the panel.
test("Invisibility on an archer the party sees by Truesight, striking such a panel: its end and the condition's are the DM's alone", () => {
  const { s, a } = warded("light", "invisibility", (s_, a_, c) => { c.senses = { truesight: 5 }; });
  assert.ok(a.cond.invisible && !unknown(s, a), "Invisible, and the party sees it");
  const r = strike(s, a.id, "shortbow");
  assert.deepEqual(r.events.filter((e) => e.hush).map((e) => e.type).sort(), ["condEnd", "effectEnd"]);
  assert.equal(r.events.find((e) => e.type === "effectEnd").why, "Archer made an attack roll");
  assert.ok(!a.cond.invisible, "the Invisibility ended");
  assert.deepEqual(viewEvents(r.events, s, PAT), [], "players are sent nothing of the roll or of what it ended");
  const lit = warded("rooms", "invisibility", (s_, a_, c) => { c.senses = { truesight: 5 }; }), rl = strike(lit.s, lit.a.id, "shortbow");
  assert.deepEqual(viewEvents(rl.events, lit.s, PAT).filter((e) => e.type === "effectEnd").map((e) => e.why), ["Archer made an attack roll"], "at a panel the party is sent it is told, as before");
});
// A hider is shown by its attack roll whatever it strikes (the attacker is revealed, not the panel): `unhidden` is sent, as before.
test("a hider that strikes such a panel is shown: `unhidden` is sent, and nothing else of the strike", () => {
  const { s, a } = warded("light", "sanctuary");
  a.hiding = { dc: 30 };
  const r = strike(s, a.id, "shortbow");
  assert.ok(r.events.some((e) => e.type === "effectEnd" && e.hush === true));
  assert.deepEqual(viewEvents(r.events, s, PAT), [{ id: a.id, type: "unhidden", why: "attack" }]);
});

// The review of #1495: a panel that falls opens the view. `editMap`'s `lookAround` reveals a region the party now has a line of sight into (`region`, which players were always sent) and, in a fight, puts who waits in
// it into the order (`joined`). Those are the fall's, not the roll's: `wallHush` leaves them alone (it marks only `HUSHED` types, and none after `mapEdit`). The first version marked every event of the strike but four
// types, so the region was revealed in the view with no event. The vault is a region in the wall's shadow; the panels have Armor Class 1 and 1 Hit Point.
const VAULT = ["6,-1", "6,0", "6,1", "6,2", "7,-1", "7,0", "7,1", "7,2"];
const vault = (s) => { for (const w of s.map.walls) if (Number.isInteger(w.ac)) { w.ac = 1; w.hp = 1; } s.map.regions = [{ id: "vault", name: "The vault", level: s.map.levels[0].id, hexes: VAULT, revealed: false }]; };
for (const fight of [false, true]) test(`a hushed strike that destroys the panel and opens a region to the party's sight${fight ? ", in a fight" : ""}: the roll's ending is the DM's, the region is told to players`, () => {
  const { s, a } = warded("light", "sanctuary", vault);
  if (fight) {
    must(s, { type: "spawn", monster: "goblin-warrior", at: { q: 6, r: 0 }, name: "Guard", hidden: true });      // hidden for the call: the DM's call would otherwise show the vault and bring the guard in (#1719)
    must(s, { type: "startEncounter", center: { q: 0, r: 0 }, radius: 9 });
    delete byName(s, "Guard").hidden;                                                                              // then it waits in the vault as it did, unknown for where it stands
    assert.ok(!s.encounter.order.some((o) => o.id === byName(s, "Guard").id), "the guard waits in the vault");
    for (let i = 0; i < 30 && s.encounter.order[s.encounter.turn].id !== a.id; i++) must(s, { type: "endTurn", actor: s.encounter.order[s.encounter.turn].id });
  }
  assert.equal(s.map.regions[0].revealed, false, "the wall hides the vault");
  const panels = s.map.walls.length, r = strike(s, a.id, "shortbow"), types = r.events.map((e) => e.type);
  assert.equal(s.map.walls.length, panels - 1, "the panel fell");
  assert.equal(s.map.regions[0].revealed, true, "and the party sees into the vault");
  assert.deepEqual(r.events.filter((e) => e.hush).map((e) => [e.type, e.name]), [["effectEnd", "Sanctuary"]], "only what the roll ended is marked");
  assert.ok(types.indexOf("effectEnd") < types.indexOf("mapEdit") && types.indexOf("mapEdit") < types.indexOf("region"));
  if (fight) assert.ok(r.events.some((e) => e.type === "joined" && e.id === byName(s, "Guard").id && e.hush === undefined), "the guard joins the fight, and its event is left as it was");
  const pat = viewEvents(r.events, s, PAT);
  assert.deepEqual(pat.filter((e) => e.type === "region"), [{ type: "region", region: "vault", name: "The vault" }], "players are sent the region");
  assert.deepEqual(pat.filter((e) => e.type === "effectEnd" || e.type === "attack" || e.type === "note"), [], "and nothing of the roll or of what it ended");
});

// ---- #1514 (DEBT T259 (2)): the question such a strike asks ----
// Heroic Inspiration's reroll (rolls.js `inspireReroll`), for a creature the DM gave it with the instruction to ask, stops the strike to ask the DM. At a panel players are not sent the question is the DM's alone: it is marked
// `hush` where it is asked (engine/hitspells.js `strikeWall`), and view-events.js `viewPrompt` sends no other player `waiting` for it. Nothing is skipped: it is asked, answered and the dice fall as they did. The twin is in
// packages/server/test/twin-wall-strike.test.js.
const inspired = (s, a, how = "ask") => { must(s, { type: "inspire", actor: a.id, on: true }); must(s, { type: "reactions", actor: a.id, set: { "heroic-inspiration": how } }); };
const strikeAsk = (s, a) => { const r = apply(s, { type: "hitWall", actor: a.id, at: { x: 20, y: 1 }, attack: "shortbow" }, DM); assert.ok(r.ok, r.error); return r; };
test("a lit archer with Heroic Inspiration (ask) strikes a panel in no hex the party is sent: the DM is asked, Pat is sent no waiting prompt, and the answer is taken as ever", () => {
  const s = lone("light"), a = byName(s, "Archer");
  inspired(s, a);
  assert.ok(!unknown(s, a), "the party sees the archer");
  strikeAsk(s, a);
  assert.equal(s.pending?.ask.trigger, "reroll", "the strike stopped to ask");
  assert.equal(s.pending.ask.hush, true, "and marked the question");
  assert.equal(viewPrompt(s, DM).trigger, "reroll", "the DM is asked");
  assert.equal(viewPrompt(s, DM).hush, true);
  assert.equal(viewPrompt(s, PAT), null, "Pat is sent no waiting prompt");
  assert.equal(view(s, PAT).prompt, null, "nor in the view");
  assert.ok(!JSON.stringify(view(s, PAT)).includes("reroll"), "nor anything of the question");
  const n = s.pending.n, r = must(s, { type: "react", prompt: n, take: s.pending.ask.options[0].reaction });
  assert.equal(s.pending ?? null, null, "answered");
  assert.ok(att(r).wall && att(r).nat !== undefined, "the roll was made");
  assert.deepEqual(viewEvents(r.events, s, PAT), [], "players are sent nothing of the roll");
  const none = lone("light"), b = byName(none, "Archer");
  inspired(none, b);
  strikeAsk(none, b);
  must(none, { type: "react", prompt: none.pending.n, take: null });
  assert.equal(none.entities[b.id].inspired, true, "declined: Heroic Inspiration is kept");
});
test("the same question at a panel the party is sent, and the party's own, tell Pat the table waits, as before", () => {
  const s = lone("rooms"), a = byName(s, "Archer");
  inspired(s, a);
  strikeAsk(s, a);
  assert.equal(s.pending.ask.trigger, "reroll");
  assert.equal(s.pending.ask.hush, undefined, "not marked");
  assert.deepEqual(viewPrompt(s, PAT), { waiting: true });
  const mine = lone("light"), f = mine.entities.fighter;
  inspired(mine, f);
  const r = apply(mine, { type: "hitWall", actor: "fighter", at: { x: 20, y: 1 }, attack: "javelin-thrown" }, DM);
  assert.ok(r.ok, r.error);
  assert.equal(mine.pending?.ask.hush, undefined, "the party's own strike is not marked");
});
test("the creature case is unchanged: a lit archer's Heroic Inspiration question at a creature the party sees tells Pat the table waits; at one it does not know of, nothing", () => {
  const s = lone("light"), a = byName(s, "Archer");
  inspired(s, a);
  must(s, { type: "place", actor: "fighter", to: { q: 2, r: 0 } });
  const r = apply(s, { type: "attack", actor: a.id, target: "fighter", attack: "shortbow" }, DM);
  assert.ok(r.ok, r.error);
  assert.equal(s.pending?.ask.trigger, "reroll");
  assert.equal(s.pending.ask.hush, undefined);
  assert.deepEqual(viewPrompt(s, PAT), { waiting: true });
});
