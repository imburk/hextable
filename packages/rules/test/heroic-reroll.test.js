// Heroic Inspiration, part 2 (#1312; SRD 5.2.1 "Heroic Inspiration": "you can expend it to reroll any die immediately after rolling it, and you must use the new roll"):
// the d20 of an attack roll or a failed saving throw, offered with the existing ask (`react` answers), by the creature's instruction (reactions.js: never / ask / always).
// Checks, damage dice, death saves, initiative and Hit Point rolls stay the DM's (docs/DEBT.md, T170).
import assert from "node:assert/strict";
import { test } from "node:test";
import { apply, makeEntity } from "../src/engine.js";
import { derive } from "../src/derive.js";
import { newGame } from "../src/scenario.js";
import { INSPIRATION, mayAsk, reactionsOf } from "../src/reactions.js";
import { playerView, viewPrompt } from "../src/view.js";

const DM = { role: "dm", userId: "dm" };
const P = { role: "player", userId: "u1" };
const ok = (s, a, ctx = DM) => { const r = apply(s, a, ctx); assert.ok(r.ok, `${a.type}: ${r.error}`); return r; };
const A = { str: 16, dex: 14, con: 14, int: 10, wis: 8, cha: 8 };
const sheet = { name: "Fi", class: "fighter", level: 1, abilities: A, skills: ["athletics"], choices: { "fighting-style": "defense" }, armour: "chain-mail", weapons: ["longsword"] };
// A fighter `hero` a player (u1) runs, with Heroic Inspiration, beside a goblin `foe` within reach. `how` is the hero's instruction.
function field(seed, how = "ask", { foeInspired = false } = {}) {
  const s = newGame(seed);
  for (const id of Object.keys(s.entities)) delete s.entities[id];
  s.settings.autoEngage = false;
  for (const k of Object.keys(s.map.levels[0].tiles)) s.map.levels[0].tiles[k] = { t: "grass" };      // flat ground: the seed changes the dice, not the valley
  s.entities.hero = makeEntity(derive(sheet).record, { id: "hero", kind: "pc", side: "party", pos: { q: 0, r: 0, z: 0 } });
  Object.assign(s.entities.hero, { owner: "u1", ownerName: "Pat", inspired: true });
  const foe = ok(s, { type: "spawn", monster: "goblin-warrior", at: { q: 1, r: 0 } }).events[0].id;
  s.entities[foe].hp = s.entities[foe].maxHp = 900;
  if (foeInspired) s.entities[foe].inspired = true;
  s.entities.hero.reactions = { [INSPIRATION]: "never" };      // Initiative is offered too (#1319): the hero keeps that roll, so the fight starts at once
  ok(s, { type: "startEncounter", center: { q: 0, r: 0 } });
  delete s.entities.hero.reactions;
  if (how !== "ask") ok(s, { type: "reactions", actor: "hero", set: { [INSPIRATION]: how } }, P);
  turn(s, "hero");
  return { s, foe };
}
// Whose turn it is, set directly (the order is the dice's).
const turn = (s, id) => { s.encounter.turn = s.encounter.order.findIndex((o) => o.id === id); s.encounter.budget = { action: 1, bonus: 1, move: 30, ...s.encounter.budget }; };
const hit = (foe) => ({ type: "attack", actor: "hero", target: foe, attack: "longsword" });
const attackOf = (r) => r.events.find((e) => e.type === "attack");
// The first seed where `pred(seed)` holds.
const seedWhere = (pred) => { for (let i = 1; i < 400; i++) if (pred(i)) return i; throw new Error("no seed"); };
// What an attack from a fresh field shows without the offer: run it with `never`.
const plain = (seed, mk) => { const { s, foe } = field(seed, "never"); return attackOf(ok(s, hit(foe), P)); };

test("an attack roll by a creature with Heroic Inspiration and the default instruction stops to ask its player; the new roll stands and it is spent", () => {
  const seed = seedWhere((n) => { const { s, foe } = field(n); const r = apply(s, hit(foe), P); if (!s.pending) return false; const first = s.pending.ask.rolled;
    const again = field(n); apply(again.s, hit(again.foe), P); const a = apply(again.s, { type: "react", prompt: again.s.pending.n, take: INSPIRATION }, P); return a.ok && attackOf(a).nat !== first; });
  const { s, foe } = field(seed);
  const before = structuredClone(s);
  const r = ok(s, hit(foe), P);
  assert.ok(s.pending, "the table waits");
  assert.equal(s.pending.ask.trigger, "reroll");
  assert.equal(s.pending.ask.roll, "attack");
  assert.equal(s.pending.ask.reactor, "hero");
  assert.deepEqual(s.pending.ask.options.map((o) => o.reaction), [INSPIRATION]);
  assert.equal(r.events.some((e) => e.type === "attack"), false, "nothing was rolled for the table yet");
  assert.deepEqual(s.entities, before.entities, "an unanswered ask changes nothing");
  assert.equal(s.entities.hero.inspired, true);
  const first = s.pending.ask.rolled;
  assert.match(s.pending.ask.options[0].name, new RegExp(`Reroll the ${first}`));
  assert.equal(apply(s, { type: "react", prompt: s.pending.n, take: "bogus" }, P).ok, false, "a rejected answer changes nothing");
  assert.ok(s.pending, "still waiting");
  const a = ok(s, { type: "react", prompt: s.pending.n, take: INSPIRATION }, P);
  assert.equal(s.pending, undefined);
  const atk = attackOf(a);
  assert.notEqual(atk.nat, first, "the new roll stands");
  assert.equal(atk.rolls[0], atk.nat);
  assert.equal(a.events.filter((e) => e.type === "attack").length, 1);
  assert.equal(s.entities.hero.inspired, undefined, "spent");
  assert.ok(a.events.some((e) => e.type === "inspired" && e.id === "hero" && e.on === false && /rerolled an attack roll/.test(e.why)));
  assert.equal(s.entities.hero.reactionUsed, false, "it uses no Reaction");
  // The dice replay: the same seed and the same answers give the same game.
  const t = field(seed); apply(t.s, hit(t.foe), P); const b = ok(t.s, { type: "react", prompt: t.s.pending.n, take: INSPIRATION }, P);
  assert.deepEqual(attackOf(b), atk);
});

test("declining keeps the roll and Heroic Inspiration; there is no second offer", () => {
  const { s, foe } = field(5);
  ok(s, hit(foe), P);
  const first = s.pending.ask.rolled;
  const a = ok(s, { type: "react", prompt: s.pending.n, take: null }, P);
  assert.equal(s.pending, undefined);
  assert.equal(attackOf(a).nat, first);
  assert.equal(s.entities.hero.inspired, true);
  assert.equal(a.events.some((e) => e.type === "inspired"), false);
  const n = plain(5);
  assert.equal(attackOf(a).nat, n.nat, "the same die as without the offer");
});

test("`never` never asks or spends; `always` rerolls a miss and leaves a hit alone", () => {
  const miss = seedWhere((n) => plain(n).hit === false && plain(n).nat !== 1);
  const strike = seedWhere((n) => plain(n).hit === true);
  { const { s, foe } = field(miss, "never"); const r = ok(s, hit(foe), P); assert.equal(s.pending, undefined); assert.equal(attackOf(r).hit, false); assert.equal(s.entities.hero.inspired, true); }
  { const { s, foe } = field(miss, "always"); const r = ok(s, hit(foe), P); assert.equal(s.pending, undefined, "no question"); assert.equal(s.entities.hero.inspired, undefined, "spent by instruction");
    assert.ok(r.events.some((e) => e.type === "inspired" && e.on === false)); assert.notEqual(attackOf(r).nat, plain(miss).nat); }
  { const { s, foe } = field(strike, "always"); const r = ok(s, hit(foe), P); assert.equal(attackOf(r).hit, true); assert.equal(s.entities.hero.inspired, true, "a hit is kept"); assert.equal(r.events.some((e) => e.type === "inspired"), false); }
});

test("with Advantage the creature rerolls one die and the question names each; the other stands", () => {
  const seed = seedWhere((n) => { const { s, foe } = field(n); ok(s, { type: "condition", actor: foe, condition: "prone", on: true }); apply(s, hit(foe), P); return !!s.pending && s.pending.ask.options.length === 2; });
  const { s, foe } = field(seed);
  ok(s, { type: "condition", actor: foe, condition: "prone", on: true });
  ok(s, hit(foe), P);
  assert.deepEqual(s.pending.ask.options.map((o) => o.reaction), [`${INSPIRATION}:0`, `${INSPIRATION}:1`]);
  const names = s.pending.ask.options.map((o) => o.name);
  const a = ok(s, { type: "react", prompt: s.pending.n, take: `${INSPIRATION}:1` }, P);
  const atk = attackOf(a);
  assert.equal(atk.mode, "adv");
  assert.equal(`Reroll the ${atk.rolls[0]}`, names[0], "the first die stands");
  assert.equal(s.entities.hero.inspired, undefined);
});

test("a failed save is offered; a save that passes is not; the new d20 stands", () => {
  const sv = (n, how = "ask", dc = 14) => { const { s } = field(n, how); const r = apply(s, { type: "save", who: ["hero"], ability: "wis", dc }, DM); return { s, r }; };
  const fail = seedWhere((n) => { const { s, r } = sv(n); return !!s.pending && s.pending.ask.trigger === "reroll"; });
  const { s } = sv(fail);
  assert.equal(s.pending.ask.roll, "save");
  assert.ok(s.pending.ask.total < 14);
  const first = s.pending.ask.rolled;
  const a = ok(s, { type: "react", prompt: s.pending.n, take: INSPIRATION }, DM);
  const save = a.events.find((e) => e.type === "save");
  assert.notEqual(save.roll, first);
  assert.equal(save.dice.find((d) => d.sides === 20 && d.counted !== false)?.value ?? save.roll, save.roll);
  assert.equal(s.entities.hero.inspired, undefined);
  assert.ok(a.events.some((e) => e.type === "inspired" && /saving throw/.test(e.why)));
  const pass = seedWhere((n) => { const { s, r } = sv(n, "ask", 4); return r.ok && !s.pending && s.entities.hero.inspired === true; });
  assert.ok(pass, "a save that passes asks nothing and spends nothing");
  // `always` rerolls the failure without asking; and does not spend it on a save no roll could pass.
  const al = seedWhere((n) => { const { s, r } = sv(n, "always"); return r.ok && s.entities.hero.inspired === undefined; });
  assert.ok(al);
  const { s: hopeless, r } = sv(al, "always", 40);
  assert.ok(r.ok && hopeless.entities.hero.inspired === true && !hopeless.pending, "no roll could reach DC 40: kept");
});

test("a foe's Heroic Inspiration is never spent unless the DM says so; then the DM is asked, not a player", () => {
  const seed = seedWhere((n) => { const { s, foe } = field(n, "never", { foeInspired: true }); const f = s.entities[foe]; ok(s, { type: "reactions", actor: foe, set: { [INSPIRATION]: "ask" } }); turn(s, foe); const r = apply(s, { type: "act", actor: foe, action: "scimitar", target: "hero" }, DM); return r.ok && !!s.pending; });
  const { s: d, foe: f0 } = field(seed, "never", { foeInspired: true });
  turn(d, f0);
  const r0 = ok(d, { type: "act", actor: f0, action: "scimitar", target: "hero" });
  assert.equal(d.pending, undefined, "default `never` for the DM's creature: no question, nothing spent");
  assert.equal(d.entities[f0].inspired, true);
  assert.equal(r0.events.some((e) => e.type === "inspired"), false);
  const { s, foe } = field(seed, "never", { foeInspired: true });
  assert.equal(mayAsk(s), false);
  ok(s, { type: "reactions", actor: foe, set: { [INSPIRATION]: "ask" } });
  assert.equal(mayAsk(s), true, "a foe set to ask could stop an action");
  turn(s, foe);
  const r = ok(s, { type: "act", actor: foe, action: "scimitar", target: "hero" });
  assert.equal(s.pending.ask.reactor, foe);
  assert.equal(r.events.find((e) => e.type === "reactionAsked")?.to, null, "asked of the DM");
  assert.equal(apply(s, { type: "react", prompt: s.pending.n, take: INSPIRATION }, P).ok, false, "a player does not answer for a foe");
  const a = ok(s, { type: "react", prompt: s.pending.n, take: INSPIRATION });
  assert.equal(s.entities[foe].inspired, undefined);
  assert.ok(a.events.some((e) => e.type === "inspired" && e.id === foe && e.on === false));
  // The party is told nothing of it: no spent event, no question.
  const v = playerView(s, P);
  assert.equal(viewPrompt(s, P), null);
});

test("the instruction is on the sheet only while it has Heroic Inspiration; a creature with none has nothing to ask", () => {
  const { s } = field(3);
  assert.ok(reactionsOf(s.entities.hero).some((r) => r.id === INSPIRATION && r.dfltPlayer === "ask" && r.dflt === "never"));
  delete s.entities.hero.inspired;
  assert.ok(!reactionsOf(s.entities.hero).some((r) => r.id === INSPIRATION));
  assert.equal(mayAsk(s), false);
});

test("the asked player is sent the roll in the question; another player only that the table waits", () => {
  const { s } = field(5);
  ok(s, hit(Object.keys(s.entities).find((k) => k !== "hero")), P);
  const q = viewPrompt(s, P);
  assert.equal(q.trigger, "reroll"); assert.equal(q.roll, "attack"); assert.equal(typeof q.rolled, "number"); assert.equal(typeof q.total, "number");
  assert.deepEqual(viewPrompt(s, { role: "player", userId: "u2" }), { waiting: true, who: "hero" });
});

// ---- ability checks (#1312): `abilityCheck` takes `{ ev, dc }` from a caller that judges the total by a DC. The callers (engine/features.js, movement.js) are outside the issue's file list: see DEBT T170 ----
import { abilityCheck } from "../src/engine/rolls.js";
test("an ability check: a failed one is rerolled by `always`, the new d20 stands and it is spent; a check that passes is kept; without the offer nothing changes", () => {
  const go = (n, how, dc, offer = true) => { const { s } = field(n, how); const ev = []; const r = abilityCheck(s, s.entities.hero, { skill: "athletics" }, false, [], [], offer ? { ev, dc } : null); return { s, ev, r }; };
  const n = seedWhere((x) => { const a = go(x, "never", 14, false).r; return a.total < 14 && 20 + a.bonus >= 14; });
  const first = go(n, "never", 14, false).r;
  const { s, ev, r } = go(n, "always", 14);
  assert.equal(s.entities.hero.inspired, undefined, "spent");
  const sp = ev.find((e) => e.type === "inspired");
  assert.ok(sp && sp.on === false && /ability check: \d+, now \d+/.test(sp.why));
  assert.equal(sp.why, `rerolled an ability check: ${first.roll}, now ${r.roll}`);
  assert.equal(r.total, r.roll + r.bonus, "the new d20 stands");
  assert.ok(!ev.some((e) => e.type === "manual"));
  // a check that already passes spends nothing; an unlisted caller (no offer) keeps the roll and the inspiration
  const m = seedWhere((x) => go(x, "never", 3, false).r.total >= 3);
  assert.equal(go(m, "always", 3).s.entities.hero.inspired, true);
  const none = go(n, "always", 14, false);
  assert.equal(none.s.entities.hero.inspired, true);
  assert.equal(none.r.roll, first.roll);
  // `ask`, where the roll cannot stop to ask: the roll stands and the DM is told by a note
  const asked = go(n, "ask", 14);
  assert.equal(asked.r.roll, first.roll);
  assert.equal(asked.s.entities.hero.inspired, true);
  assert.ok(asked.ev.some((e) => e.type === "manual" && e.name === "Heroic Inspiration"));
});
