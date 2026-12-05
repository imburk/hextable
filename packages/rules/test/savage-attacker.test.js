// Savage Attacker (SRD 5.2.1 origin feat; DEBT C13, #1342): once a turn, on a hit with a weapon, the weapon's damage dice are rolled twice
// and the higher total is used. Both rolls are told in a note; a second hit that turn, or a creature without the feat, rolls once.
import assert from "node:assert/strict";
import { test } from "node:test";
import { apply, current, makeEntity } from "../src/engine.js";
import { derive } from "../src/derive.js";
import { newGame } from "../src/scenario.js";

const DM = { role: "dm", userId: "dm" };
const ok = (r) => { assert.ok(r.ok, r.error); return r; };
const SAVAGE = [{ id: "savage-attacker", at: "background" }];
const sheet = (feats) => ({ name: "Fi", class: "fighter", level: 5, subclass: "champion", abilities: { str: 16, dex: 14, con: 14, int: 10, wis: 8, cha: 8 },
  skills: ["athletics", "perception"], choices: { "fighting-style": "defense" }, weapons: ["longsword"], ...(feats ? { feats } : {}) });
const turnOf = (s, id) => { for (let i = 0; i < 12 && current(s) !== id; i++) ok(apply(s, { type: "endTurn", actor: current(s) }, DM)); assert.equal(current(s), id); };

// A hero at 0,0 and a goblin beside it (Armor Class 1, so only a 1 misses), a fight begun and the hero's turn.
function field(feats, seed) {
  const s = newGame(7);
  for (const id of Object.keys(s.entities)) delete s.entities[id];
  for (const t of Object.values(s.map.levels[0].tiles)) t.t = "grass";
  s.settings.autoEngage = false;
  s.entities.hero = makeEntity(derive(sheet(feats)).record, { id: "hero", kind: "pc", side: "party", pos: { q: 0, r: 0, z: 0 } });
  const foe = ok(apply(s, { type: "spawn", monster: "goblin-warrior", at: { q: 1, r: 0 } }, DM)).events.find((e) => e.type === "spawned").id;
  Object.assign(s.entities[foe], { hp: 5000, maxHp: 5000, ac: 1 });
  ok(apply(s, { type: "startEncounter", center: { q: 0, r: 0 }, radius: 8 }, DM));
  turnOf(s, "hero");
  s.rng = seed;
  return { s, foe };
}
const swing = (s, foe) => ok(apply(s, { type: "attack", actor: "hero", attack: "longsword", target: foe }, DM)).events;
const hit = (ev) => ev.find((e) => e.type === "attack")?.hit === true;
const savage = (ev) => ev.filter((e) => e.type === "note" && /^Savage Attacker/.test(e.text));
const dealt = (ev) => ev.find((e) => e.type === "damage");
const dieCount = (ev) => (ev.find((e) => e.type === "attack").crit ? 2 : 1);      // a Critical Hit doubles the weapon's dice

test("the feat is on the creature and the pack entry is no longer manual", () => {
  const { s } = field(SAVAGE, 1);
  assert.ok(s.entities.hero.feats.some((f) => f.id === "feat-savage-attacker"));
  assert.equal(derive(sheet(SAVAGE)).record.feats.find((f) => f.id === "feat-savage-attacker").tier, "assist");
});

test("a hit with the feat rolls the weapon's dice twice and deals the higher total, and tells both", () => {
  let checked = 0, differed = 0;
  for (let seed = 1; seed <= 40; seed++) {
    const { s, foe } = field(SAVAGE, seed);
    const ev = swing(s, foe);
    if (!hit(ev)) continue;
    const [note] = savage(ev), d = dealt(ev);
    assert.ok(note, "the first weapon hit tells both rolls");
    const [, a, b, used] = /(\d+) and (\d+); (\d+) used/.exec(note.text).map(Number);
    assert.equal(used, Math.max(a, b), "the higher total is used");
    assert.equal(d.amount, used, "and it is what the target takes");
    assert.equal(d.dice.length, dieCount(ev), "the event shows the roll that was used, not both");
    if (a !== b) differed++;
    checked++;
  }
  assert.ok(checked >= 20 && differed >= 5, `enough seeded hits to mean something (${checked} hits, ${differed} differing)`);
});

test("a second hit in the same turn rolls once, and the next turn it is back", () => {
  let tried = 0, renewed = 0;
  for (let seed = 1; seed <= 60 && tried < 5; seed++) {
    const { s, foe } = field(SAVAGE, seed);
    const one = swing(s, foe);
    if (!hit(one)) continue;
    const two = swing(s, foe);                                   // the Extra Attack
    if (!hit(two)) continue;
    tried++;
    assert.equal(savage(one).length, 1);
    assert.equal(savage(two).length, 0, "once a turn");
    // One roll of the die, not two: the dice before and after it are the same seeded stream as for a creature that never had the feat (see below).
    assert.equal(dealt(two).dice.length, dieCount(two));
    ok(apply(s, { type: "endTurn", actor: "hero" }, DM));
    turnOf(s, "hero");
    const next = swing(s, foe);
    if (hit(next)) { renewed++; assert.equal(savage(next).length, 1, "a new turn, a new use"); }
  }
  assert.ok(tried >= 3 && renewed >= 1, "found seeds where both attacks hit, and a hit on the next turn");
});

test("a creature without the feat rolls the damage dice once and tells nothing", () => {
  let hits = 0;
  for (let seed = 1; seed <= 30; seed++) {
    const { s, foe } = field(undefined, seed);
    const ev = swing(s, foe);
    if (!hit(ev)) continue;
    hits++;
    assert.equal(savage(ev).length, 0);
    assert.equal(dealt(ev).dice.length, dieCount(ev));
  }
  assert.ok(hits >= 20);
});

test("with the feat the second die is really rolled: the seeded stream moves on by one die", () => {
  const withFeat = field(SAVAGE, 11), without = field(undefined, 11);
  const a = swing(withFeat.s, withFeat.foe), b = swing(without.s, without.foe);
  assert.ok(hit(a) && hit(b), "seed 11 hits for both");
  assert.notEqual(withFeat.s.rng, without.s.rng, "the extra d8 consumed the dice seed");
});
