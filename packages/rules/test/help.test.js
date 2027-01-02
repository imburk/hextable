// The Help action (SRD 5.2.1 "Help [Action]"; #2445): { type: 'help', actor, target, skill? }. Build note: docs/specs/rules-expansion.md, "Build notes: the Help action".
import assert from "node:assert/strict";
import { test } from "node:test";
import { derive } from "../src/derive.js";
import { apply, current, makeEntity } from "../src/engine.js";
import { passive } from "../src/engine/rolls.js";
import { proficientSkills, UNSEEN_HELP } from "../src/modifiers.js";
import { newGame } from "../src/scenario.js";
import { playerView, viewEvents } from "../src/view.js";

const DM = { role: "dm", userId: "dm" };
const PAT = { role: "player", userId: "pat" };
const ok = (r) => { assert.ok(r.ok, r.error); return r; };
const A = { str: 14, dex: 14, con: 12, int: 10, wis: 14, cha: 10 };
const fighter = (name, skills) => ({ name, class: "fighter", level: 2, abilities: A, skills, choices: { "fighting-style": "defense" } });

// Three heroes on open grass, one goblin beside the first. The goblin cannot fall to one blow, so a test decides who is up.
function table(seed = 3) {
  const s = newGame(seed);
  for (const id of Object.keys(s.entities)) delete s.entities[id];
  for (const k of Object.keys(s.map.levels[0].tiles)) s.map.levels[0].tiles[k] = { t: "grass" };
  s.settings.autoEngage = false;
  [["tam", "Tamsin", ["perception", "athletics"], { q: 0, r: 0 }], ["bram", "Bram", ["stealth", "athletics"], { q: 2, r: 0 }], ["cara", "Cara", ["history", "insight"], { q: 2, r: -1 }]].forEach(([id, name, skills, pos]) => {
    const sheet = fighter(name, skills), e = makeEntity(derive(sheet).record, { id, kind: "pc", side: "party", pos: { ...pos, z: 0 } });
    e.sheet = structuredClone(sheet); e.owner = id === "tam" ? "pat" : null;
    s.entities[id] = e;
  });
  const g = ok(apply(s, { type: "spawn", monster: "goblin-warrior", at: { q: 1, r: 0 } }, DM)).events[0].id;
  Object.assign(s.entities[g], { hp: 200, maxHp: 200 });
  return { s, g };
}
const endTurn = (s) => ok(apply(s, { type: "endTurn", actor: current(s) }, DM));
const turnOf = (s, id) => { for (let i = 0; i < 20 && current(s) !== id; i++) endTurn(s); assert.equal(current(s), id); };
function fight(seed) {
  const t = table(seed);
  ok(apply(t.s, { type: "startEncounter", center: t.s.entities.tam.pos, radius: 30 }, DM));
  turnOf(t.s, "tam");
  return t;
}
const helps = (s) => (s.effects ?? []).filter((fx) => fx.help);
const distract = (g) => ({ type: "help", actor: "tam", target: g });
const swing = (s, who, g) => ok(apply(s, { type: "attack", actor: who, target: g, attack: s.entities[who].attacks[0].id }, DM)).events.find((e) => e.type === "attack");
const refused = (s, act, pattern, ctx = DM) => {
  const before = JSON.stringify(s), r = apply(s, act, ctx);
  assert.equal(r.ok, false, "refused");
  assert.match(r.error, pattern);
  assert.equal(JSON.stringify(s), before, "a refused action changes nothing");
};

// The first seed in which the ally's attack on the distracted goblin ends as `want` says.
function seedWhere(want) {
  for (let seed = 1; seed < 200; seed++) {
    const { s, g } = fight(seed);
    ok(apply(s, distract(g), DM));
    s.entities.bram.pos = { q: 1, r: -1, z: 0 };
    turnOf(s, "bram");
    if (!helps(s).length) continue;
    const a = swing(s, "bram", g);
    if (want(a)) return { s, g, a };
  }
  assert.fail("no seed gives that outcome");
}

for (const [how, want] of [["hit", (a) => a.hit], ["miss", (a) => !a.hit]]) {
  test(`distract: the next attack by an ally has Advantage and Help is its reason; a ${how} uses it up`, () => {
    const { s, g, a } = seedWhere(want);
    assert.equal(a.mode, "adv");
    assert.deepEqual(a.why, ["Help"]);
    assert.equal(helps(s).length, 0, "used up");
    turnOf(s, "cara");
    s.entities.cara.pos = { q: 0, r: 1, z: 0 };
    assert.ok(!swing(s, "cara", g).why?.includes("Help"), "the next ally has none");
  });
}

test("distract: it takes the action; the event and the effect say whom", () => {
  const { s, g } = fight();
  const r = ok(apply(s, distract(g), DM));
  assert.deepEqual(r.events.find((e) => e.type === "help"), { type: "help", id: "tam", target: g });
  assert.equal(s.encounter.budget.action, 0);
  assert.equal(helps(s)[0].parts[0].target, g);
  refused(s, distract(g), /already used an action/);
});

test("distract: the helper's own attack and an enemy's attack neither have it nor use it", () => {
  const { s, g } = fight();
  s.entities.tam.features.extraAttack = 0;
  s.encounter.budget.action = 2;       // Action Surge's second action, by hand
  ok(apply(s, distract(g), DM));
  const own = swing(s, "tam", g);
  assert.ok(!own.why?.includes("Help") && own.mode !== "adv", "not the helper's own");
  assert.equal(helps(s).length, 1);
  // The goblin's own friend attacking it (the DM may): an enemy of the helper does not use it.
  const g2 = ok(apply(s, { type: "spawn", monster: "goblin-warrior", at: { q: 1, r: 1 } }, DM)).events[0].id;
  turnOf(s, g2);
  const theirs = ok(apply(s, { type: "act", actor: g2, action: s.entities[g2].actions[0].id, target: g }, DM)).events.find((e) => e.type === "attack");
  assert.ok(!theirs.why?.includes("Help"));
  assert.equal(helps(s).length, 1, "an enemy of the helper does not use it");
});

test("distract: it ends at the start of the helper's next turn, and when the fight ends", () => {
  const { s, g } = fight();
  ok(apply(s, distract(g), DM));
  endTurn(s);
  while (current(s) !== "tam") { assert.equal(helps(s).length, 1, "kept through the others' turns"); endTurn(s); }
  assert.equal(helps(s).length, 0);
  ok(apply(s, distract(g), DM));
  ok(apply(s, { type: "endEncounter" }, DM));
  assert.equal(helps(s).length, 0);
});

test("distract: refusals change nothing", () => {
  const t = table();
  refused(t.s, distract(t.g), /for a fight/);
  const { s, g } = fight();
  refused(s, { type: "help", actor: "tam", target: "tam" }, /itself/);
  refused(s, { type: "help", actor: "tam", target: "bram" }, /not an enemy/);
  refused(s, { type: "help", actor: "tam", target: "nobody" }, /No such creature/);
  refused(s, { type: "help", actor: "bram", target: g }, /turn/);
  s.entities[g].pos = { q: 4, r: 0, z: 0 };
  refused(s, distract(g), /out of reach/);
  refused(s, distract(g), /isn't yours/, { role: "player", userId: "sam" });
});

test("distract: a creature the party does not know of is answered as one that is nothing", () => {
  const { s, g } = fight();
  s.entities[g].hidden = true;
  const a = apply(s, distract(g), PAT), b = apply(s, distract("zzz"), PAT);
  assert.equal(a.ok, false);
  assert.equal(a.error, b.error);
});

test("a check: the ally's next check with the skill has Advantage, once; another skill and a passive score have none", () => {
  const { s } = table();
  const r = ok(apply(s, { type: "help", actor: "tam", target: "bram", skill: "athletics" }, PAT));
  assert.deepEqual(r.events, [{ type: "help", id: "tam", target: "bram", skill: "athletics" }]);
  const check = (skill) => ok(apply(s, { type: "check", actor: "bram", skill }, DM)).events.find((e) => e.type === "check");
  assert.ok(check("stealth").mode === undefined);
  assert.equal(helps(s).length, 1);
  const c = check("athletics");
  assert.equal(c.mode, "adv");
  assert.deepEqual(c.why, ["Help"]);
  assert.equal(helps(s).length, 0);
  assert.equal(check("athletics").mode, undefined);
  const was = passive(s, s.entities.bram, "perception");
  ok(apply(s, { type: "help", actor: "tam", target: "bram", skill: "perception" }, DM));
  assert.equal(passive(s, s.entities.bram, "perception"), was);
});

test("a check: only a skill the helper is proficient in, for a living ally; refusals change nothing", () => {
  const { s, g } = table();
  const h = (target, skill) => ({ type: "help", actor: "tam", target, skill });
  assert.ok(proficientSkills(s, s.entities.tam).includes("perception"));
  assert.ok(!proficientSkills(s, s.entities.tam).includes("stealth"));
  refused(s, h("bram", "stealth"), /isn't proficient in Stealth/);
  refused(s, h("bram", "cooking"), /Unknown skill/);
  refused(s, h(g, "perception"), /not Tamsin's ally/);
  s.entities.bram.hp = 0;
  refused(s, h("bram", "perception"), /is down/);
  s.entities.bram.hp = 5; s.entities.tam.cond.incapacitated = {};
  refused(s, h("bram", "perception"), /can't act/);
});

test("a check out of a fight costs nothing, lasts until game time passes, and a helper holds one at a time", () => {
  const { s } = table();
  const h = (target, skill) => ({ type: "help", actor: "tam", target, skill });
  ok(apply(s, h("bram", "perception"), DM));
  ok(apply(s, h("cara", "athletics"), DM));
  assert.deepEqual(helps(s).map((fx) => fx.parts[0].target), ["cara"]);
  ok(apply(s, { type: "advanceTime", minutes: 1 }, DM));
  assert.equal(helps(s).length, 0);
});

test("a check in a fight takes the action and ends at the start of the helper's next turn", () => {
  const { s } = fight();
  ok(apply(s, { type: "help", actor: "tam", target: "bram", skill: "athletics" }, DM));
  assert.equal(s.encounter.budget.action, 0);
  endTurn(s);
  turnOf(s, "tam");
  assert.equal(helps(s).length, 0);
});

test("a familiar that cannot attack can Help, both ways", () => {
  const { s, g } = table();
  const owl = ok(apply(s, { type: "spawn", monster: "owl", at: { q: 1, r: -1 } }, DM)).events[0].id;
  ok(apply(s, { type: "bond", actor: owl, to: "tam", kind: "familiar", noAttack: true }, DM));
  assert.ok(s.entities[owl].bond.noAttack);
  ok(apply(s, { type: "help", actor: owl, target: "bram", skill: "stealth" }, PAT));
  ok(apply(s, { type: "startEncounter", center: s.entities.tam.pos, radius: 30 }, DM));
  turnOf(s, owl);
  ok(apply(s, { type: "help", actor: owl, target: g }, PAT));
  assert.equal(helps(s).at(-1).parts[0].help.side, "party");
});

test("the DM ends it like any lasting effect, and so may the helper's player", () => {
  const { s } = table();
  ok(apply(s, { type: "help", actor: "tam", target: "bram", skill: "perception" }, DM));
  ok(apply(s, { type: "endEffect", effect: helps(s)[0].id }, PAT));
  assert.equal(helps(s).length, 0);
});

test("a Help by a creature the party does not know of holds, and nothing a player is sent tells of it", () => {
  const { s, g } = fight();
  const g2 = ok(apply(s, { type: "spawn", monster: "goblin-warrior", at: { q: 0, r: 1 } }, DM)).events[0].id;
  Object.assign(s.entities[g2], { hiding: { dc: 30 } });
  turnOf(s, g2);
  const r = ok(apply(s, { type: "help", actor: g2, target: "tam" }, DM));
  assert.deepEqual(viewEvents(r.events, s, PAT), []);
  assert.ok(!JSON.stringify(playerView(s, PAT)).includes("Help"));
  const id = helps(s)[0].id;
  refused(s, { type: "endEffect", effect: id }, /No such effect/, PAT);
  turnOf(s, g);
  const a = ok(apply(s, { type: "act", actor: g, action: s.entities[g].actions[0].id, target: "tam" }, DM));
  assert.deepEqual(a.events.find((e) => e.type === "attack").why, [UNSEEN_HELP]);
  const sent = JSON.stringify(viewEvents(a.events, s, PAT));
  assert.ok(!/Help/.test(sent), sent);
});

// Past tam's place in round 2, with tam's turn not taken (the place must not be the last, or the round's own end would end the Help anyway).
function pastPlace(s) {
  const at = () => s.encounter.order.findIndex((o) => o.id === "tam");
  assert.ok(at() < s.encounter.order.length - 1, "someone comes after");
  while (!(s.encounter.round === 2 && s.encounter.turn > at())) endTurn(s);
}
for (const [how, make] of [
  ["down", (s) => { endTurn(s); Object.assign(s.entities.tam, { hp: 0, death: { s: 0, f: 0 } }); s.entities.tam.cond.unconscious = {}; }],
  ["dead", (s) => { endTurn(s); Object.assign(s.entities.tam, { hp: 0, dead: true }); }],
  ["held", (s) => { endTurn(s); ok(apply(s, { type: "stepAway", actor: "tam", how: "hold" }, DM)); }],
]) {
  test(`a Help ends when its helper's place passes without a turn: ${how}`, () => {
    const { s, g } = fight();
    ok(apply(s, distract(g), DM));
    make(s);
    assert.equal(helps(s).length, 1);
    pastPlace(s);
    assert.equal(helps(s).length, 0);
  });
}

test("a Help stays through the helper's own turn going on at the end of the round (stepping away, `end`)", () => {
  const { s, g } = fight();
  ok(apply(s, distract(g), DM));
  ok(apply(s, { type: "stepAway", actor: "tam", how: "end" }, DM));
  ok(apply(s, { type: "stepBack", actor: "tam" }, DM));
  turnOf(s, "tam");
  assert.equal(s.encounter.round, 1);
  assert.equal(helps(s).length, 1);
});

test("a check needs no sight: a Blinded helper, an Invisible ally; a hidden one is still not there", () => {
  const { s } = table();
  const help = { type: "help", actor: "tam", target: "bram", skill: "athletics" };
  s.entities.tam.cond.blinded = {};
  s.entities.bram.cond.invisible = {};
  ok(apply(s, help, PAT));
  s.entities.bram.hidden = true;
  refused(s, help, /No such creature/, PAT);
});

for (const sight of ["rooms", "los"]) {
  test(`distract needs no sight: a foe the party knows of and is sent, which the helper can't see (${sight})`, () => {
    const { s, g } = fight();
    s.settings.sight = sight;
    s.entities.tam.cond.blinded = {};
    if (sight === "rooms") s.entities[g].cond.invisible = {};
    assert.ok(playerView(s, PAT).entities[g]?.pos, "where it stands is no secret");
    ok(apply(s, distract(g), PAT));
    assert.equal(helps(s).length, 1);
  });
}

test("distract: a foe the party does not know of is refused in the same words near, far or nowhere", () => {
  const { s, g } = fight();
  s.entities[g].hidden = true;
  const said = (target) => apply(s, distract(target), PAT).error;
  const near = said(g);
  s.entities[g].pos = { q: 6, r: 0, z: 0 };
  assert.equal(said(g), near);
  assert.equal(said("zzz"), near);
});

test("two helpers on one foe: the reason is said once, and both are used", () => {
  const { s, g } = fight();
  ok(apply(s, distract(g), DM));
  s.entities.cara.pos = { q: 0, r: 1, z: 0 };
  turnOf(s, "cara");
  if (!helps(s).some((fx) => fx.source === "tam")) assert.fail("tam's Help is gone before cara's turn: pick a seed");
  ok(apply(s, { type: "help", actor: "cara", target: g }, DM));
  s.entities.bram.pos = { q: 1, r: -1, z: 0 };
  s.entities[g].pos = { q: 1, r: 0, z: 0 };
  turnOf(s, "bram");
  assert.equal(helps(s).length, 2, "both still stand");
  assert.deepEqual(swing(s, "bram", g).why, ["Help"]);
  assert.equal(helps(s).length, 0);
});
