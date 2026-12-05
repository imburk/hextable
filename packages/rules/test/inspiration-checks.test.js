// Heroic Inspiration for ability checks (#1315, DEBT T170 (1)): a failed check that is judged against a DC offers its d20 for a reroll, as an attack roll or a save does (#1312).
// The action stops to ask its player (`react` answers and re-runs it), `never` makes no offer, `always` rerolls without asking, and the dice replay from the seed.
import assert from "node:assert/strict";
import { test } from "node:test";
import { apply, makeEntity } from "../src/engine.js";
import { derive } from "../src/derive.js";
import { newGame } from "../src/scenario.js";
import { INSPIRATION } from "../src/reactions.js";

const DM = { role: "dm", userId: "dm" };
const P = { role: "player", userId: "u1" };
const ok = (s, a, ctx = DM) => { const r = apply(s, a, ctx); assert.ok(r.ok, `${a.type}: ${r.error}`); return r; };
const A = { str: 16, dex: 14, con: 14, int: 10, wis: 8, cha: 8 };
const sheet = { name: "Fi", class: "fighter", level: 1, abilities: A, skills: ["athletics", "stealth"], choices: { "fighting-style": "defense" }, armour: "chain-mail", weapons: ["longsword"] };
// A fighter `hero` a player (u1) runs, with Heroic Inspiration, on flat ground; `ally` lies dying beside it; `foe` is a goblin far away. `how` is the hero's instruction.
function field(seed, how = "ask") {
  const s = newGame(seed);
  for (const id of Object.keys(s.entities)) delete s.entities[id];
  s.settings.autoEngage = false;
  for (const k of Object.keys(s.map.levels[0].tiles)) s.map.levels[0].tiles[k] = { t: "grass" };
  s.entities.hero = makeEntity(derive(sheet).record, { id: "hero", kind: "pc", side: "party", pos: { q: 0, r: 0, z: 0 } });
  Object.assign(s.entities.hero, { owner: "u1", ownerName: "Pat", inspired: true });
  s.entities.ally = makeEntity(derive({ ...sheet, name: "Al" }).record, { id: "ally", kind: "pc", side: "party", pos: { q: 1, r: 0, z: 0 } });
  Object.assign(s.entities.ally, { hp: 0, death: { s: 0, f: 0 } }); s.entities.ally.cond.unconscious = {}; s.entities.ally.cond.prone = {};
  if (how !== "ask") ok(s, { type: "reactions", actor: "hero", set: { [INSPIRATION]: how } }, P);
  return s;
}
const checks = (r) => r.events.filter((e) => e.type === "check");
// The families: each is [name, set-up, action, the DC it is judged by (the roll fails below it)].
const FAMILIES = {
  check: [(s) => {}, { type: "check", actor: "hero", skill: "athletics", dc: 22 }, 22, DM],     // only the DM sets a DC
  hide: [(s) => {}, { type: "hide", actor: "hero" }, 15],
  stabilize: [(s) => {}, { type: "stabilize", actor: "hero", target: "ally" }, 10],
  // A leap that comes down in Difficult Terrain: a DC 10 Dexterity (Acrobatics) check or Prone (movement.js).
  leap: [(s) => { s.map.levels[0].tiles["3,0"] = { t: "forest" }; }, { type: "leap", actor: "hero", to: { q: 3, r: 0 } }, 10, DM],
  escape: [(s) => { s.entities.hero.cond.grappled = { holds: [{ by: "foe", escape: 22 }] }; s.entities.foe = makeEntity(derive({ ...sheet, name: "Gr" }).record, { id: "foe", kind: "pc", side: "party", pos: { q: 1, r: 1, z: 0 } }); }, { type: "escape", actor: "hero", from: "foe" }, 22],
};

for (const [name, [prep, act, dc, who = P]] of Object.entries(FAMILIES)) {
  // A failed check with `ask`: the action stops, nothing changed; the answer rerolls the d20, which stands, and spends it.
  test(`${name}: a failed check by a creature with Heroic Inspiration stops to ask; the new d20 stands and it is spent`, () => {
    let seed = 0, first = null;
    for (let n = 1; n < 300 && !seed; n++) { const t = field(n); prep(t); apply(t, act, who); if (!t.pending) continue; const was = t.pending.ask.rolled; const a = apply(t, { type: "react", prompt: t.pending.n, take: INSPIRATION }, P); if (a.ok && checks(a)[0].roll !== was) seed = n; }
    assert.ok(seed, "a seed where the first roll fails");
    const s = field(seed); prep(s);
    const before = structuredClone(s.entities);
    const r = ok(s, act, who);
    assert.ok(s.pending, "the table waits");
    assert.equal(s.pending.ask.trigger, "reroll");
    assert.equal(s.pending.ask.roll, "check");
    assert.equal(s.pending.ask.reactor, "hero");
    assert.equal(checks(r).length, 0, "nothing was rolled for the table yet");
    assert.deepEqual(s.entities, before, "an unanswered ask changes nothing");
    first = s.pending.ask.rolled;
    const a = ok(s, { type: "react", prompt: s.pending.n, take: INSPIRATION }, P);
    assert.equal(s.pending, undefined);
    assert.equal(checks(a).length, 1);
    assert.notEqual(checks(a)[0].roll, first, "the new roll stands");
    assert.equal(s.entities.hero.inspired, undefined, "spent");
    assert.ok(a.events.some((e) => e.type === "inspired" && e.id === "hero" && e.on === false && /rerolled an ability check/.test(e.why)));
    // The dice replay.
    const t = field(seed); prep(t); apply(t, act, who); const b = ok(t, { type: "react", prompt: t.pending.n, take: INSPIRATION }, P);
    assert.deepEqual(checks(b), checks(a));
    // Declining keeps it and the roll; there is no second offer.
    const u = field(seed); prep(u); apply(u, act, who);
    const d = ok(u, { type: "react", prompt: u.pending.n, take: null }, P);
    assert.equal(u.pending, undefined);
    assert.equal(checks(d)[0].roll, first);
    assert.equal(u.entities.hero.inspired, true);
  });
  test(`${name}: with the instruction never there is no question and the roll stands`, () => {
    for (let n = 1; n < 40; n++) { const s = field(n, "never"); prep(s); ok(s, act, who); assert.equal(s.pending, undefined); assert.equal(s.entities.hero.inspired, true); }
  });
  if (name !== "check") test(`${name}: always rerolls a failed check without asking`, () => {
    let spent = 0;
    for (let n = 1; n < 40; n++) { const s = field(n, "always"); prep(s); ok(s, act, who); assert.equal(s.pending, undefined); if (!s.entities.hero.inspired) spent++; }
    assert.ok(spent > 0, "it was spent on some failed rolls");
  });
}
test("a check with no DC offers no reroll (nothing judges it failed)", () => {
  for (let n = 1; n < 20; n++) { const s = field(n); ok(s, { type: "check", actor: "hero", skill: "athletics" }, P); assert.equal(s.pending, undefined); assert.equal(s.entities.hero.inspired, true); }
});

// A check the DM gave a secret DC (#1315): the player is told neither the DC nor the result, so the question is asked on every roll, pass or fail.
// Under `always` it must not reroll at once on a failure (that would show one): `mayAskInspired` (reactions.js) counts only `ask`, so there the action cannot stop, the roll stands and the DM is told.
for (const dc of [5, 30]) {
  test(`a secret check (DC ${dc}) is offered for a reroll, whatever the roll; the question says nothing of failing`, () => {
    for (let n = 1; n < 12; n++) {
      const s = field(n);
      const r = ok(s, { type: "check", actor: "hero", skill: "athletics", dc }, DM);
      assert.ok(s.pending, "asked");
      assert.equal(s.pending.ask.roll, "check");
      assert.equal(s.pending.ask.dc, undefined, "the DC is not in the question");
      assert.ok(!/fail|pass|succe/i.test(JSON.stringify(s.pending.ask)), "no word of the result");
      assert.equal(r.events.filter((e) => e.type === "check").length, 0);
      const first = s.pending.ask.rolled;
      const kept = ok(s, { type: "react", prompt: s.pending.n, take: null }, P);
      assert.equal(checks(kept)[0].roll, first);
      assert.equal(s.entities.hero.inspired, true);
    }
  });
  test(`a secret check (DC ${dc}) under "always" never rerolls by itself, so it shows no result`, () => {
    for (let n = 1; n < 12; n++) { const s = field(n, "always"); ok(s, { type: "check", actor: "hero", skill: "athletics", dc }, DM); assert.equal(s.entities.hero.inspired, true); }
  });
}
