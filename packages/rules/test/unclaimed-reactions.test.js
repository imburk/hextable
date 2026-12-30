// A party character nobody has claimed is asked its other questions through the DM as it is asked about Divine Smite (#1635, DEBT T278 (2) and (3), after #1527): a Reaction
// whose instruction the DM set to `ask` (Shield, an Opportunity Attack, Counterspell, Hellish Rebuke, ...) and Heroic Inspiration. It is the question a claimed hero's player gets,
// numbered from `askedDM`, sent to no player, answered by the DM with `react`. The defaults do not change: nothing is asked unless the DM set `ask`. A monster's `ask` is still a note,
// and a hero set aside under `standIn` (played by the DM's auto-play) is not waited on. engine/shared.js `heroOfNobody` and `ask`; reactions.js `mayAsk`.
import assert from "node:assert/strict";
import { test } from "node:test";
import { aiStep } from "../src/ai.js";
import { apply, current, makeEntity } from "../src/engine.js";
import { derive } from "../src/derive.js";
import { mayAsk } from "../src/reactions.js";
import { newGame } from "../src/scenario.js";
import { view, viewEvents, viewPrompt } from "../src/view.js";

const DM = { role: "dm", userId: "dm" };
const PAT = { role: "player", userId: "pat" }, KIM = { role: "player", userId: "kim" };
const ok = (r) => { assert.ok(r.ok, r.error); return r; };
const no = (r, re) => { assert.equal(r.ok, false, "should have been refused"); if (re) assert.match(r.error, re); };

// The wizard and the fighter, a goblin (m1) beside the wizard. `claim`: who has the wizard and the fighter (null: nobody; the fighter is Kim's when it is claimed at all).
function field({ claimed = false, seed = 7 } = {}) {
  const s = newGame(seed);
  for (const id of Object.keys(s.entities)) if (!["wizard", "fighter", "m1"].includes(id)) delete s.entities[id];
  for (const t of Object.values(s.map.levels[0].tiles)) t.t = "grass";
  s.settings.autoEngage = false;
  s.entities.wizard.spells.push("shield");
  if (claimed) {
    ok(apply(s, { type: "claim", entity: "wizard", user: "pat", userName: "Pat" }, PAT));
    ok(apply(s, { type: "claim", entity: "fighter", user: "kim", userName: "Kim" }, KIM));
  }
  s.entities.wizard.reactions = { shield: "ask" };
  ok(apply(s, { type: "place", actor: "wizard", to: { q: 0, r: 0 } }, DM));
  ok(apply(s, { type: "place", actor: "m1", to: { q: 1, r: 0 } }, DM));
  ok(apply(s, { type: "place", actor: "fighter", to: { q: -3, r: 0 } }, DM));
  for (const e of Object.values(s.entities)) e.hp = e.maxHp = 500;
  return s;
}
const fight = (s) => ok(apply(s, { type: "startEncounter", center: { q: 0, r: 0 }, radius: 8 }, DM));
const turnOf = (s, id) => { for (let i = 0; i < 20 && current(s) !== id; i++) ok(apply(s, { type: "endTurn", actor: current(s) }, DM)); assert.equal(current(s), id); };
const swing = (s, target = "wizard") => { s.encounter.budget.action = 1; return apply(s, { type: "act", actor: "m1", action: "scimitar", target }, DM); };
const scimitar = (s) => s.entities.m1.actions.find((a) => a.id === "scimitar").effects[0];
const react = (s, x, ctx = DM) => apply(s, { type: "react", prompt: s.pending?.n, ...x }, ctx);
const game = (s) => { const c = structuredClone({ ...s, timeline: null, asked: null, askedDM: null, seq: null }); for (const e of Object.values(c.entities)) delete e.reactions; return c; };
// A goblin about to hit the wizard, who has Shield set to `w`.
function shieldUp(w, o) {
  const s = field(o);
  s.entities.wizard.reactions = { shield: w };
  scimitar(s).bonus = 40;
  fight(s); turnOf(s, "m1");
  return s;
}

test("Shield on ask: an unclaimed hero is hit, the DM is asked, and the DM's yes casts Shield and the attack is judged with it", () => {
  const s = shieldUp("ask");
  assert.equal(s.entities.wizard.owner ?? null, null);
  assert.equal(mayAsk(s), true, "so the engine copies the game before an action that could wait");
  const before = JSON.stringify({ e: s.entities, seed: s.seed, rng: s.rng, enc: s.encounter });
  const r = ok(swing(s));
  assert.deepEqual(r.events.map((e) => e.type), ["reactionAsked"]);
  assert.equal(r.events[0].to, null, "no player is asked");
  assert.equal(JSON.stringify({ e: s.entities, seed: s.seed, rng: s.rng, enc: s.encounter }).length, before.length);
  assert.ok(s.pending.n < 0, "numbered from the DM's own counter (#878)");
  assert.equal(s.asked, undefined);
  assert.equal(s.pending.ask.reactor, "wizard");
  assert.equal(s.pending.ask.trigger, "hit");
  assert.deepEqual(s.pending.ask.options.map((o) => [o.reaction, o.slots]), [["shield", [1]]]);
  assert.equal(viewPrompt(s, DM).trigger, "hit");
  // Nobody else is sent the question; the table waits, and nothing else goes on.
  for (const who of [PAT, KIM]) {
    assert.deepEqual(viewPrompt(s, who), { waiting: true });
    assert.deepEqual(viewEvents(r.events, s, who), []);
    no(react(s, { take: "shield" }, who), /isn't yours/);
  }
  no(apply(s, { type: "endTurn", actor: "m1" }, DM), /waiting/);
  assert.equal(aiStep(s, "m1"), null, "the monster AI does not act on a waiting table");
  const done = ok(react(s, { take: "shield" }));
  assert.equal(s.pending, undefined);
  assert.equal(done.events.find((e) => e.type === "reactionAnswered").by, "dm");
  const types = done.events.map((e) => e.type);
  assert.ok(types.indexOf("reaction") < types.indexOf("attack"));
  assert.equal(done.events.find((e) => e.type === "attack").ac, s.entities.wizard.ac + 5, "the attack is judged against the raised Armor Class");
  assert.equal(s.entities.wizard.slots[1], 1);
  assert.equal(s.entities.wizard.reactionUsed, true);
  assert.equal(done.events.some((e) => e.type === "manual"), false);
});

test("asking the DM is replay-exact: yes is the same game as `always`, no the same as `never`; a save and reload answers the same", () => {
  for (const seed of [1, 2, 3]) {
    const always = shieldUp("always", { seed }), never = shieldUp("never", { seed });
    ok(swing(always)); ok(swing(never));
    const take = shieldUp("ask", { seed }), skip = shieldUp("ask", { seed });
    ok(swing(take)); ok(react(take, { take: "shield" }));
    ok(swing(skip)); ok(react(skip, { take: null }));
    assert.deepEqual(game(take), game(always), `seed ${seed}: taken`);
    assert.deepEqual(game(skip), game(never), `seed ${seed}: declined`);
  }
  const s = shieldUp("ask");
  ok(swing(s));
  const copy = JSON.parse(JSON.stringify(s));
  assert.deepEqual(ok(react(copy, { take: "shield" })).events, ok(react(s, { take: "shield" })).events);
});

test("the defaults do not change: an unclaimed hero's Shield is never asked unless the DM set `ask`", () => {
  const s = field();
  delete s.entities.wizard.reactions;
  assert.equal(mayAsk(s), false, "nothing could wait");
  scimitar(s).bonus = 40;
  fight(s); turnOf(s, "m1");
  const r = ok(swing(s));
  assert.equal(s.pending, undefined);
  assert.equal(r.events.some((e) => e.type === "reactionAsked" || e.type === "manual" || e.type === "reaction"), false);
});

test("an unclaimed hero's Opportunity Attack on ask: the DM is asked as the enemy walks away, and the answer makes it", () => {
  const s = field();
  ok(apply(s, { type: "place", actor: "fighter", to: { q: 1, r: 1 } }, DM));
  ok(apply(s, { type: "reactions", actor: "fighter", set: { "opportunity-attack": "ask" } }, DM));
  fight(s); turnOf(s, "m1");
  const r = ok(apply(s, { type: "move", actor: "m1", to: { q: 4, r: -1 } }, DM));
  assert.deepEqual(r.events.map((e) => e.type), ["reactionAsked"]);
  assert.equal(r.events[0].to, null);
  assert.equal(s.entities.m1.pos.q, 1, "it has not moved yet");
  assert.ok(s.pending.n < 0);
  assert.deepEqual([s.pending.ask.reactor, s.pending.ask.trigger, s.pending.ask.by], ["fighter", "leave", "m1"]);
  assert.deepEqual(viewPrompt(s, PAT), { waiting: true });
  no(react(s, { take: "opportunity-attack" }, KIM), /isn't yours/);
  const done = ok(react(s, { take: "opportunity-attack" }));
  assert.ok(done.events.some((e) => e.type === "attack" && e.actor === "fighter" && e.opportunity));
  assert.ok(done.events.some((e) => e.type === "moved" && e.id === "m1"));
  assert.equal(s.entities.fighter.reactionUsed, true);
  assert.equal(done.events.some((e) => e.type === "manual"), false);
});

test("a claimed hero: its player is asked, as before", () => {
  const s = field({ claimed: true });
  s.entities.wizard.reactions = { shield: "ask" };
  scimitar(s).bonus = 40;
  fight(s); turnOf(s, "m1");
  const r = ok(swing(s));
  assert.equal(r.events[0].to, "pat");
  assert.ok(s.pending.n > 0, "a player's own number");
  assert.equal(viewPrompt(s, PAT).trigger, "hit");
  assert.deepEqual(viewPrompt(s, KIM), { waiting: true, who: "wizard" });
  ok(react(s, { take: "shield" }, PAT));
  assert.equal(s.entities.wizard.slots[1], 1);

  const t = field({ claimed: true });
  t.entities.wizard.reactions["opportunity-attack"] = "always";   // #2288: it holds Shield, so it would be asked first; this is about the fighter's question
  ok(apply(t, { type: "place", actor: "fighter", to: { q: 1, r: 1 } }, DM));
  ok(apply(t, { type: "reactions", actor: "fighter", set: { "opportunity-attack": "ask" } }, KIM));
  fight(t); turnOf(t, "m1");
  ok(apply(t, { type: "move", actor: "m1", to: { q: 4, r: -1 } }, DM));
  assert.equal(viewPrompt(t, KIM).trigger, "leave");
  assert.ok(t.pending.n > 0);
});

test("a monster on ask: the DM is told, as before, and nothing waits", () => {
  const s = field();
  const foe = s.entities.foe = structuredClone(s.entities.wizard);
  delete foe.owner; delete foe.reactions;
  Object.assign(foe, { id: "foe", name: "Foe", side: "foe", kind: "npc", pos: { q: -1, r: 0, z: 0 }, reactionUsed: false, reactions: { shield: "ask" }, ac: 1 });
  s.entities.fighter.attacks[0].bonus = 40;
  ok(apply(s, { type: "place", actor: "fighter", to: { q: -2, r: 0 } }, DM));
  fight(s); turnOf(s, "fighter");
  const r = ok(apply(s, { type: "attack", actor: "fighter", target: "foe", attack: s.entities.fighter.attacks[0].id }, DM));
  assert.equal(s.pending, undefined);
  assert.ok(r.events.some((e) => e.type === "manual" && e.partial && e.actor === "foe" && /ask the DM/.test(e.text)));
  assert.equal(r.events.some((e) => e.type === "reactionAsked"), false);
  // A foe built as a character, and a companion, are no hero of nobody either.
  for (const over of [{ kind: "pc", side: "foe" }, { kind: "npc", bond: { to: "fighter" } }]) {
    const t = field();
    Object.assign(t.entities.wizard, over);
    assert.equal(mayAsk(t), false, JSON.stringify(over));
  }
});

test("a hero set aside under standIn is played by the DM's auto-play, which never waits: the DM is told in a note, as before", () => {
  const s = shieldUp("ask");
  ok(apply(s, { type: "stepAway", actor: "wizard", how: "standIn" }, DM));
  assert.equal(s.entities.wizard.away.how, "standIn");
  // A total Shield would turn: where it would not, a set-aside hero's hit makes no note (#2271). A swing on a copy tells the die.
  const seen = ok(swing(structuredClone(s))).events.find((e) => e.type === "attack");
  scimitar(s).bonus = seen.ac - seen.nat + 1;
  const r = ok(swing(s));
  assert.equal(s.pending, undefined);
  assert.equal(r.events.some((e) => e.type === "reactionAsked"), false);
  assert.ok(r.events.some((e) => e.type === "manual" && e.actor === "wizard" && /Nobody was asked about Shield: .* is set aside/.test(e.text)));
});

test("the brain plays on: a goblin's turn against an unclaimed hero set to ask stops once for the DM and goes on with the answer", () => {
  const s = shieldUp("ask");
  const step = () => { const a = aiStep(s, "m1"); return a && apply(s, a, DM); };
  let asked = 0;
  for (let i = 0; i < 12 && current(s) === "m1"; i++) {
    if (s.pending) { asked++; assert.equal(aiStep(s, "m1"), null, "it waits"); ok(react(s, { take: "shield" })); continue; }
    ok(step());
  }
  assert.ok(asked >= 1, "the DM was asked");
  assert.equal(s.pending, undefined);
  assert.notEqual(current(s), "m1", "its turn ended");
});

test("a solo turn of a stand-in paladin with a slot and a Bonus Action left does not stall", () => {
  const s = newGame(7);
  for (const id of Object.keys(s.entities)) if (!["rogue", "m1"].includes(id)) delete s.entities[id];
  for (const t of Object.values(s.map.levels[0].tiles)) t.t = "grass";
  s.settings.autoEngage = false;
  s.entities.hero = makeEntity(derive({ name: "Ka", class: "paladin", level: 5, subclass: "devotion", abilities: { str: 16, dex: 10, con: 14, int: 8, wis: 12, cha: 16 },
    skills: ["athletics", "religion"], choices: { "fighting-style": "defense" }, armour: "chain-mail", weapons: ["longsword"] }).record, { id: "hero", kind: "pc", side: "party", pos: { q: 0, r: 0, z: 0 } });
  ok(apply(s, { type: "place", actor: "rogue", to: { q: -3, r: 0 } }, DM));
  ok(apply(s, { type: "place", actor: "m1", to: { q: 1, r: 0 } }, DM));
  Object.assign(s.entities.m1, { hp: 500, maxHp: 500, ac: 1 });
  s.entities.hero.reactions = { "opportunity-attack": "ask" };
  fight(s); turnOf(s, "hero");
  ok(apply(s, { type: "stepAway", actor: "hero", how: "standIn" }, DM));
  for (let i = 0; i < 12 && current(s) === "hero"; i++) {
    const a = aiStep(s, "hero");
    assert.ok(a, "the brain has something to do");
    ok(apply(s, a, DM));
    assert.equal(s.pending, undefined, "nothing waits on a question nobody answers");
  }
  assert.notEqual(current(s), "hero", "its turn ended");
});

test("Heroic Inspiration on ask: an unclaimed hero's reroll is a question to the DM, as for a claimed hero's player (DEBT T278 (2): this already was one, through `askDM`)", () => {
  // Rolling Initiative is where it is offered on any roll; the fight's start stops to ask.
  const prep = (claimed) => {
    const s = field({ claimed });
    ok(apply(s, { type: "inspire", actor: "fighter", on: true }, DM));
    ok(apply(s, { type: "reactions", actor: "fighter", set: { "heroic-inspiration": "ask" } }, DM));
    assert.equal(mayAsk(s), true);
    fight(s);
    return s;
  };
  const s = prep(false);
  assert.ok(s.pending, "the fight's start waits");
  assert.ok(s.pending.n < 0, "the DM's question");
  assert.equal(s.pending.ask.trigger, "reroll");
  assert.equal(s.pending.ask.reactor, "fighter");
  assert.deepEqual(viewPrompt(s, PAT), { waiting: true });
  assert.equal(s.entities.fighter.inspired, true, "still held");
  ok(react(s, { take: null }));
  assert.equal(s.pending, undefined);
  assert.equal(s.entities.fighter.inspired, true, "declined: not spent");
  assert.ok(s.encounter);
  // A claimed hero's player is asked the same.
  const c = prep(true);
  assert.ok(c.pending.n > 0);
  assert.equal(viewPrompt(c, KIM).trigger, "reroll");
});

// The caster's light (Conjure Celestial, zones.js `lightFor`) is a question no instruction asked, so an unclaimed hero is not asked it (#1635, review): it falls by side as it always did for a caster no player
// controls, even when something else made `apply` take a copy of the game (another hero's `ask`), where the question could have stopped. `mayAskLight` never expects it for such a caster.
test("an unclaimed cleric's Conjure Celestial is not asked which light, with a copy of the game taken for another hero's Shield on ask", () => {
  const s = newGame(5);
  for (const id of Object.keys(s.entities)) if (s.entities[id].side !== "party") delete s.entities[id];
  for (const k of Object.keys(s.map.levels[0].tiles)) s.map.levels[0].tiles[k] = { t: "grass" };
  s.settings.autoEngage = false;
  for (const [id, [q, r]] of Object.entries({ wizard: [-6, 0], fighter: [-4, 2], rogue: [-4, -2], cleric: [-3, 1] })) ok(apply(s, { type: "place", actor: id, to: { q, r } }, DM));
  for (const e of Object.values(s.entities)) { e.maxHp = 400; e.hp = 200; }
  Object.assign(s.entities.cleric, { slots: { 7: 3 }, slotsMax: { 7: 3 } });
  s.entities.cleric.abil.wis = 30; s.entities.cleric.spells.push("conjure-celestial");
  assert.equal(s.entities.cleric.owner ?? null, null, "nobody has claimed the cleric");
  Object.assign(s.entities.wizard, { owner: "pat", ownerName: "Pat", reactions: { shield: "ask" } });
  s.entities.wizard.spells.push("shield");
  assert.equal(mayAsk(s), true, "a copy is taken for the wizard's Shield");
  const g = ok(apply(s, { type: "spawn", monster: "goblin-warrior", at: { q: 9, r: 0 } }, DM)).events.find((e) => e.type === "spawned").id;
  Object.assign(s.entities[g], { hp: 500, maxHp: 900 }); s.entities[g].abil.dex = 1;
  ok(apply(s, { type: "startEncounter", center: { q: 0, r: 0 }, radius: 12 }, DM)); turnOf(s, "cleric");
  ok(apply(s, { type: "cast", actor: "cleric", spell: "conjure-celestial", slot: 7, hex: { q: 3, r: 0 } }, DM));
  assert.equal(s.pending, undefined);
  turnOf(s, g);
  s.entities[g].pos = { q: 3, r: 0, z: 0 };
  const r = ok(apply(s, { type: "endTurn", actor: g }, DM));
  assert.equal(s.pending, undefined, "nothing waits");
  assert.equal(r.events.some((e) => e.type === "reactionAsked"), false);
  const z = r.events.find((e) => e.type === "zone");
  assert.ok(z, "the zone went off on the goblin");
  assert.deepEqual([z.light, z.chosen], ["searing", "side"]);
});
