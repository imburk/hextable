// Savage Attacker (SRD 5.2.1 origin feat, #1342): once a turn, a weapon hit's damage dice are rolled twice and the higher total is used.
import assert from "node:assert/strict";
import { test } from "node:test";
import { apply, current, makeEntity } from "../src/engine.js";
import { derive } from "../src/derive.js";
import { CONTENT } from "../src/content/index.js";
import { newGame } from "../src/scenario.js";

const DM = { role: "dm", userId: "dm" };
const ok = (r) => { assert.ok(r.ok, r.error); return r; };
const A = { str: 16, dex: 12, con: 14, int: 10, wis: 10, cha: 8 };
const SAVAGE = [{ id: "savage-attacker", at: "background" }];
const fighter = (feats) => ({ name: "Brenna", class: "fighter", level: 5, subclass: "champion", abilities: A, skills: ["athletics", "perception"],
  choices: { "fighting-style": "defense" }, armour: "chain-mail", weapons: ["longsword"], ...(feats ? { feats } : {}) });

// The hero beside m1 in a fight, on its own turn, with every attack sure to hit (an Armor Class nothing misses but a natural 1).
function fight(feats, seed) {
  const s = newGame(7);
  for (const id of Object.keys(s.entities)) if (id !== "m1") delete s.entities[id];
  for (const t of Object.values(s.map.levels[0].tiles)) t.t = "grass";
  s.settings.autoEngage = false;
  s.entities.hero = makeEntity(derive(fighter(feats)).record, { id: "hero", kind: "pc", side: "party", pos: { q: 0, r: 0, z: 0 } });
  ok(apply(s, { type: "place", actor: "m1", to: { q: 1, r: 0 } }, DM));
  for (const e of Object.values(s.entities)) e.hp = e.maxHp = 500;
  s.entities.m1.ac = -50;
  ok(apply(s, { type: "startEncounter", center: { q: 0, r: 0 }, radius: 8 }, DM));
  for (let i = 0; i < 20 && current(s) !== "hero"; i++) ok(apply(s, { type: "endTurn", actor: current(s) }, DM));
  assert.equal(current(s), "hero");
  s.rng = seed;
  return s;
}
const swing = (s) => {
  const hp = s.entities.m1.hp, r = ok(apply(s, { type: "attack", actor: "hero", target: "m1", attack: "longsword" }, DM));
  const atk = r.events.find((x) => x.type === "attack");
  assert.ok(atk.hit, "the attack hits");
  return { dealt: hp - s.entities.m1.hp, crit: atk.crit, savage: r.events.filter((x) => x.type === "note" && /^Savage Attacker/.test(x.text)) };
};
const told = (note) => { const m = /rolled twice, (\d+) \(.*\) and (\d+) \(.*\); (\d+) kept$/.exec(note.text); assert.ok(m, note.text); return m.slice(1).map(Number); };

test("the feat is entered at assist and plays: the engine rolls, the DM may pick the lower roll", () => {
  const f = CONTENT.feats["savage-attacker"];
  assert.equal(f.tier, "assist");
  assert.match(f.text, /higher/);
  assert.ok(derive(fighter(SAVAGE)).record.feats.some((x) => x.id === "feat-savage-attacker"));
});

test("Savage Attacker: the first weapon hit of a turn rolls the damage twice and keeps the higher; the second hit rolls once", () => {
  let found = 0;
  for (let seed = 1; seed < 400 && found < 3; seed++) {
    const plain = fight(undefined, seed), feat = fight(SAVAGE, seed);
    const a = swing(plain), b = swing(feat);
    if (a.crit || b.crit) continue;
    assert.equal(a.savage.length, 0, "a creature without the feat rolls once");
    assert.equal(b.savage.length, 1, "both rolls are told");
    const [r1, r2, kept] = told(b.savage[0]);
    assert.equal(r1, a.dealt, "the first roll is the roll a creature without the feat makes");
    assert.equal(kept, Math.max(r1, r2));
    assert.equal(b.dealt, kept, "the higher total is dealt");
    if (r2 > r1) found++;
    // Extra Attack: the second hit of the same turn rolls once.
    const c = swing(feat);
    assert.equal(c.savage.length, 0, "once a turn");
    // The next turn of the hero's it is back.
    for (let i = 0; i < 20 && (current(feat) === "hero" || i === 0); i++) ok(apply(feat, { type: "endTurn", actor: current(feat) }, DM));
    for (let i = 0; i < 20 && current(feat) !== "hero"; i++) ok(apply(feat, { type: "endTurn", actor: current(feat) }, DM));
    assert.equal(swing(feat).savage.length, 1, "a new turn, a new use");
  }
  assert.equal(found, 3, "seeds where the second roll was the higher one, so it was the one kept");
});

test("Savage Attacker doubles only the weapon's dice: an Unarmed Strike (flat damage, not a weapon) rolls once", () => {
  const s = fight(SAVAGE, 11);
  const r = ok(apply(s, { type: "attack", actor: "hero", target: "m1", attack: "unarmed-strike" }, DM));
  assert.ok(r.events.find((x) => x.type === "attack").hit);
  assert.equal(r.events.filter((x) => x.type === "note" && /^Savage Attacker/.test(x.text)).length, 0, "an Unarmed Strike is not a weapon");
  assert.equal(swing(s).savage.length, 1, "the turn's use is still there for the weapon");
});
