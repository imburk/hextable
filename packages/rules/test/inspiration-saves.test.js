// Heroic Inspiration for the saves that had no offer (#1317, DEBT T170 (2)/(3)): the repeated end-of-turn save, the Concentration save, and the Death Saving Throw.
// As for an ability check (#1315) the action stops to ask its player (`react` answers and re-runs it), `never` makes no offer, `always` rerolls a failure without asking, and the dice replay from the seed.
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
const fighter = { name: "Fi", class: "fighter", level: 1, abilities: A, skills: [], choices: { "fighting-style": "defense" }, armour: "chain-mail", weapons: ["longsword"] };
const wizard = { name: "Wz", class: "wizard", level: 3, abilities: { ...A, int: 18 }, spells: ["hold-person"] };
// A `hero` a player (u1) runs, with Heroic Inspiration, on flat ground; `foe` is a goblin far away that keeps the fight going. `how` is the hero's instruction.
function field(seed, how, sheet = fighter) {
  const s = newGame(seed);
  for (const id of Object.keys(s.entities)) delete s.entities[id];
  s.settings.autoEngage = false;
  for (const k of Object.keys(s.map.levels[0].tiles)) s.map.levels[0].tiles[k] = { t: "grass" };
  s.entities.hero = makeEntity(derive(sheet).record, { id: "hero", kind: "pc", side: "party", pos: { q: 0, r: 0, z: 0 } });
  Object.assign(s.entities.hero, { owner: "u1", ownerName: "Pat", inspired: true });
  const foe = ok(s, { type: "spawn", monster: "goblin-warrior", at: { q: 6, r: 0 } }).events[0].id;
  s.entities[foe].hp = s.entities[foe].maxHp = 900;
  s.foeId = foe;
  return s;
}
const instruct = (s, how) => ok(s, { type: "reactions", actor: "hero", set: { [INSPIRATION]: how } }, P);
const turn = (s, id) => { s.encounter.turn = s.encounter.order.findIndex((o) => o.id === id); s.encounter.budget = { action: 1, bonus: 1, move: 30 }; };
// Initiative is offered too (#1319): the hero keeps the roll, so these tests reach the saves.
const fight = (s) => { s.entities.hero.reactions = { ...s.entities.hero.reactions, [INSPIRATION]: "never" }; return ok(s, { type: "startEncounter", center: { q: 0, r: 0 } }); };
const of = (r, type) => r.events.filter((e) => e.type === type);

// The families: [set-up (returns false if the seed does not give the situation), the action that rolls the save, the event it is told in].
const FAMILIES = {
  // Held by Hold Person: the Wisdom save at the end of its own turn (durations.js, the repeated save).
  "end-of-turn save": [(s, how) => {
    s.entities.wiz = makeEntity(derive({ ...wizard, name: "Wz" }).record, { id: "wiz", kind: "pc", side: "party", pos: { q: 2, r: 0, z: 0 } });
    fight(s); instruct(s, "never"); turn(s, "wiz");
    ok(s, { type: "cast", actor: "wiz", spell: "hold-person", targets: ["hero"], slot: 2 }, DM);
    instruct(s, how); turn(s, "hero");
    return !!s.entities.hero.cond.paralyzed;
  }, { type: "endTurn", actor: "hero" }, P, "save", (e) => e.against === "Hold Person"],
  // Concentrating on Hold Person (held on the goblin), the hero is hurt: the Constitution save.
  "Concentration save": [(s, how) => {
    s.entities.hero = makeEntity(derive(wizard).record, { id: "hero", kind: "pc", side: "party", pos: { q: 0, r: 0, z: 0 } });
    Object.assign(s.entities.hero, { owner: "u1", ownerName: "Pat", inspired: true });
    s.entities.hero.hp = s.entities.hero.maxHp = 200;      // hurt, not downed
    s.entities[s.foeId].pos = { q: 2, r: 0, z: 0 };
    fight(s); instruct(s, "never"); turn(s, "hero");
    ok(s, { type: "cast", actor: "hero", spell: "hold-person", targets: [s.foeId], slot: 2 }, DM);
    instruct(s, how);
    return s.effects?.some((f) => f.conc && f.source === "hero");
  }, { type: "harm", actor: "hero", amount: 20, dtype: "slashing" }, DM, "concentration", () => true],
  // Dying at the start of its turn (resolve.js): the Death Saving Throw.
  "death save": [(s, how) => {
    fight(s);      // it goes down after the fight starts, so that its own first turn is not the dying one
    Object.assign(s.entities.hero, { hp: 0, death: { s: 0, f: 0 } }); s.entities.hero.cond.unconscious = {}; s.entities.hero.cond.prone = {};
    instruct(s, how);
    const i = s.encounter.order.findIndex((o) => o.id === "hero");
    s.encounter.turn = (i + s.encounter.order.length - 1) % s.encounter.order.length;
    return true;
  }, null, DM, "deathSave", () => true],
};
for (const [name, [prep, act, who, type, pick]] of Object.entries(FAMILIES)) {
  const run = (s) => act ? apply(s, act, who) : apply(s, { type: "endTurn", actor: s.encounter.order[s.encounter.turn].id }, DM);
  const make = (n, how) => { const s = field(n); return prep(s, how) ? s : null; };
  const rolled = (r) => of(r, type).find(pick);
  const answer = (s, take) => apply(s, { type: "react", prompt: s.pending.n, take }, P);
  // The first seed where the roll fails, is offered, and the new d20 differs from the old.
  const asked = () => {
    for (let n = 1; n < 400; n++) {
      const s = make(n, "ask"); if (!s) continue;
      run(s); if (!s.pending) continue;
      const was = s.pending.ask.rolled, a = answer(s, INSPIRATION);
      if (a.ok && rolled(a)?.roll !== was) return n;
    }
    assert.fail("a seed where the first roll fails");
  };

  test(`${name}: a failed save by a creature with Heroic Inspiration stops to ask; the new d20 stands and it is spent`, () => {
    const seed = asked();
    const s = make(seed, "ask");
    const before = structuredClone(s.entities);
    const r = run(s);
    assert.ok(r.ok, r.error);
    assert.ok(s.pending, "the table waits");
    assert.equal(s.pending.ask.trigger, "reroll");
    assert.equal(s.pending.ask.roll, "save");
    assert.equal(s.pending.ask.reactor, "hero");
    assert.equal(rolled(r), undefined, "nothing was rolled for the table yet");
    assert.deepEqual(s.entities, before, "an unanswered ask changes nothing");
    const first = s.pending.ask.rolled;
    const a = ok(s, { type: "react", prompt: s.pending.n, take: INSPIRATION }, P);
    assert.equal(s.pending, undefined);
    assert.notEqual(rolled(a).roll, first, "the new roll stands");
    assert.equal(s.entities.hero.inspired, undefined, "spent");
    assert.ok(a.events.some((e) => e.type === "inspired" && e.id === "hero" && e.on === false && /rerolled a saving throw/.test(e.why)));
    // The dice replay from the seed.
    const t = make(seed, "ask"); run(t); const b = ok(t, { type: "react", prompt: t.pending.n, take: INSPIRATION }, P);
    assert.deepEqual(of(b, type), of(a, type));
    // Declining keeps it and the roll; there is no second offer.
    const u = make(seed, "ask"); run(u);
    const d = ok(u, { type: "react", prompt: u.pending.n, take: null }, P);
    assert.equal(u.pending, undefined);
    assert.equal(rolled(d).roll, first);
    assert.equal(u.entities.hero.inspired, true);
  });
  test(`${name}: with the instruction never there is no question and the roll stands`, () => {
    let n = 0;
    for (let seed = 1; seed < 60; seed++) { const s = make(seed, "never"); if (!s) continue; n++; const r = run(s); assert.ok(r.ok, r.error); assert.equal(s.pending, undefined); assert.equal(s.entities.hero.inspired, true); }
    assert.ok(n > 5);
  });
  test(`${name}: always rerolls a failed save without asking, and a pass is kept`, () => {
    let spent = 0, kept = 0;
    for (let seed = 1; seed < 80; seed++) {
      const s = make(seed, "always"); if (!s) continue;
      const r = run(s); assert.ok(r.ok, r.error); assert.equal(s.pending, undefined);
      if (!s.entities.hero.inspired) { spent++; assert.ok(r.events.some((e) => e.type === "inspired" && /rerolled a saving throw/.test(e.why))); } else kept++;
    }
    assert.ok(spent > 0, "it was spent on some failed rolls");
    assert.ok(kept > 0, "and kept on others");
  });
  test(`${name}: a creature that passes is not asked`, () => {
    let passed = 0;
    for (let seed = 1; seed < 60; seed++) { const s = make(seed, "ask"); if (!s) continue; const r = run(s); if (s.pending) continue; passed++; assert.equal(s.entities.hero.inspired, true); }
    assert.ok(passed > 0);
  });
}

// Out of a fight the clock's rounds roll the dying creature's saves (`deathSavesOver`); the action can still stop, so the same question is asked and the answer re-runs the time.
test("death save out of a fight: asked as in one; the answer re-runs the time and spends it", () => {
  const make = (n, how) => { const s = field(n); Object.assign(s.entities.hero, { hp: 0, death: { s: 0, f: 0 } }); s.entities.hero.cond.unconscious = {}; s.entities.hero.cond.prone = {}; instruct(s, how); return s; };
  const t = { type: "advanceTime", minutes: 0.1 };
  let seed = 0;
  for (let n = 1; n < 200 && !seed; n++) { const s = make(n, "ask"); apply(s, t, DM); if (s.pending) seed = n; }
  assert.ok(seed, "a seed where the first save fails");
  const s = make(seed, "ask"); const before = structuredClone(s.entities);
  ok(s, t, DM);
  assert.equal(s.pending.ask.roll, "save");
  assert.deepEqual(s.entities, before);
  const first = s.pending.ask.rolled;
  const a = ok(s, { type: "react", prompt: s.pending.n, take: INSPIRATION }, P);
  assert.equal(of(a, "deathSave").length, 1);
  assert.equal(s.entities.hero.inspired, undefined);
  assert.ok(a.events.some((e) => e.type === "inspired" && /rerolled a saving throw/.test(e.why)));
  const u = make(seed, "ask"); apply(u, t, DM);
  const d = ok(u, { type: "react", prompt: u.pending.n, take: null }, P);
  assert.equal(of(d, "deathSave")[0].roll, first);
  assert.equal(u.entities.hero.inspired, true);
});
