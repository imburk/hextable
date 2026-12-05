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

// Search and Dispel Magic (#1324, DEBT T170 (2)).
// Search: the Perception roll is offered on every Search under `ask` and `always`, whether or not anything hides, so the question tells nothing; the new d20 stands in the totals.
const search = (s) => apply(s, { type: "search", actor: "hero" }, P);
for (const hider of [false, true]) {
  test(`Search (${hider ? "a creature hides nearby" : "nothing hides"}): the roll is offered for a reroll whatever it is; the new d20 stands`, () => {
    for (let n = 1; n < 8; n++) {
      const s = field(n);
      if (hider) { s.entities.foe = makeEntity(derive({ ...sheet, name: "Gr" }).record, { id: "foe", kind: "pc", side: "party", pos: { q: 2, r: 0, z: 0 } }); s.entities.foe.side = "monster"; s.entities.foe.hiding = { dc: 40 }; }
      const r = search(s);
      assert.ok(r.ok, r.error);
      assert.ok(s.pending, "asked on every Search");
      assert.equal(s.pending.ask.roll, "check");
      assert.ok(!/fail|pass|succe/i.test(JSON.stringify(s.pending.ask)), "no word of the result");
      const was = s.pending.ask.rolled;
      const a = ok(s, { type: "react", prompt: s.pending.n, take: INSPIRATION }, P);
      const c = checks(a)[0];
      assert.equal(s.entities.hero.inspired, undefined, "spent");
      assert.equal(c.search, true);
      assert.equal(c.dimTotal, undefined);
      assert.equal(c.total, c.roll + c.bonus, "the new d20 is the one that counts");
      if (c.dice[0] !== undefined && was !== c.roll) return;
    }
  });
}
test("Search: never makes no offer; always asks, as for a secret check, and never rerolls by itself", () => {
  const s = field(3, "never"); assert.ok(search(s).ok); assert.equal(s.pending, undefined); assert.equal(s.entities.hero.inspired, true);
  const t = field(3, "always"); assert.ok(search(t).ok); assert.ok(t.pending, "asked"); assert.equal(t.entities.hero.inspired, true);
  const u = field(3); ok(u, { type: "search", actor: "hero" }, P); ok(u, { type: "react", prompt: u.pending.n, take: null }, P);
  assert.equal(u.entities.hero.inspired, true, "keeping the roll spends nothing");
});

// Dispel Magic: the caster's check against a spell above its reach is offered for a reroll only on a failure (the caster sees whether the spell ended).
{
  const wiz = { name: "Wyn", class: "wizard", level: 13, subclass: "evoker", abilities: { str: 10, dex: 14, con: 12, int: 18, wis: 12, cha: 10 }, skills: ["arcana"], spells: ["dispel-magic"] };
  const ward = (seed, how = "ask") => {
    const s = newGame(seed);
    for (const id of Object.keys(s.entities)) delete s.entities[id];
    s.settings.autoEngage = false;
    for (const k of Object.keys(s.map.levels[0].tiles)) s.map.levels[0].tiles[k] = { t: "grass" };
    s.entities.wyn = makeEntity(derive(wiz).record, { id: "wyn", kind: "pc", side: "party", owner: "u1", ownerName: "Pat", pos: { q: 0, r: 0, z: 0 } });
    s.entities.wyn.sheet = structuredClone(wiz);
    Object.assign(s.entities.wyn, { inspired: true });
    s.entities.ally = makeEntity(derive({ ...sheet, name: "Al" }).record, { id: "ally", kind: "pc", side: "party", pos: { q: 1, r: 0, z: 0 } });
    s.entities.ally.hp = s.entities.ally.maxHp;
    s.effects.push({ id: "fx1", name: "Death Ward", spell: "death-ward", source: "ally", level: 4, parts: [{ target: "ally" }] });
    if (how !== "ask") ok(s, { type: "reactions", actor: "wyn", set: { [INSPIRATION]: how } }, P);
    return s;
  };
  const dispelIt = (s) => apply(s, { type: "cast", actor: "wyn", spell: "dispel-magic", target: "ally" }, P);
  test("Dispel Magic: a failed check is offered for a reroll; a success is not; the reroll stands and the spell ends or not by it", () => {
    let asked = 0, passed = 0;
    for (let n = 1; n < 60 && !(asked && passed); n++) {
      const s = ward(n);
      const r = dispelIt(s);
      assert.ok(r.ok, r.error);
      if (!s.pending) { passed++; assert.equal(s.entities.wyn.inspired, true, "no offer on a success"); assert.ok(checks(r)[0].total >= 14); continue; }
      asked++;
      assert.equal(s.pending.ask.roll, "check");
      assert.ok(s.effects.some((f) => f.id === "fx1"), "nothing ended while it waits");
      const a = ok(s, { type: "react", prompt: s.pending.n, take: INSPIRATION }, P);
      const c = checks(a)[0];
      assert.equal(s.entities.wyn.inspired, undefined, "spent");
      assert.equal(s.effects.some((f) => f.id === "fx1"), c.total < 14, "it ends by the new roll");
    }
    assert.ok(asked && passed, "both seen");
  });
  test("Dispel Magic: never makes no offer; always rerolls a failure by itself", () => {
    for (let n = 1; n < 60; n++) { const s = ward(n, "never"); assert.ok(dispelIt(s).ok); assert.equal(s.pending, undefined); assert.equal(s.entities.wyn.inspired, true); }
    let used = 0;
    for (let n = 1; n < 60; n++) { const s = ward(n, "always"); assert.ok(dispelIt(s).ok); assert.equal(s.pending, undefined); if (!s.entities.wyn.inspired) used++; }
    assert.ok(used, "a failure was rerolled");
  });
}
