// Savage Attacker (SRD 5.2.1 "Feats", #1342): once per turn, on a hit with a weapon, the weapon's damage dice are
// rolled twice and one roll is used. The engine rolls both on the first weapon hit of a turn and keeps the higher
// (engine/resolve.js `weaponRoll`); the roll set aside is in the damage event as `drop` faces, and a note names both.
import assert from "node:assert/strict";
import { test } from "node:test";
import { apply, current, makeEntity } from "../src/engine.js";
import { derive, validate } from "../src/derive.js";
import { CONTENT } from "../src/content/index.js";
import { faceSum } from "../src/rng.js";
import { newGame } from "../src/scenario.js";

const DM = { role: "dm", userId: "dm" };
const ok = (r) => { assert.ok(r.ok, r.error); return r; };
const SAVAGE = [{ id: "savage-attacker", at: "background" }];
const fighter = (feats, more = {}) => ({ name: "Brenna", class: "fighter", level: 5, subclass: "champion", abilities: { str: 15, dex: 14, con: 14, int: 12, wis: 10, cha: 8 },
  skills: ["athletics", "perception"], choices: { "fighting-style": "defense" }, armour: "chain-mail", weapons: ["longsword", "longbow", "unarmed-strike"], ...(feats ? { feats } : {}), ...more });

// A fighter (two attacks with the Attack action) beside an ogre that every roll but a natural 1 hits, on its turn in a fight.
function field(seed, feats, { crit = false } = {}) {
  const s = newGame(7);
  for (const id of Object.keys(s.entities)) if (id !== "m1") delete s.entities[id];
  for (const t of Object.values(s.map.levels[0].tiles)) t.t = "grass";
  s.settings.autoEngage = false;
  s.entities.hero = makeEntity(derive(fighter(feats)).record, { id: "hero", kind: "pc", side: "party", pos: { q: 0, r: 0, z: 0 } });
  if (crit) s.entities.hero.critOn = 2;
  ok(apply(s, { type: "place", actor: "m1", to: { q: 1, r: 0 } }, DM));
  Object.assign(s.entities.m1, { hp: 900, maxHp: 900, ac: 1 });
  ok(apply(s, { type: "startEncounter", center: { q: 0, r: 0 }, radius: 8 }, DM));
  for (let i = 0; i < 20 && current(s) !== "hero"; i++) ok(apply(s, { type: "endTurn", actor: current(s) }, DM));
  s.rng = seed;
  return s;
}
const swing = (s, attack = "longsword") => ok(apply(s, { type: "attack", actor: "hero", target: "m1", attack }, DM)).events;
const hitOf = (ev) => ev.find((e) => e.type === "attack")?.hit;
const dmg = (ev) => ev.find((e) => e.type === "damage" && e.target === "m1");
const kept = (d) => d.dice.filter((x) => !x.drop), aside = (d) => d.dice.filter((x) => x.drop);
const sum = (faces) => faces.reduce((n, x) => n + x.value, 0);
const noted = (ev) => ev.find((e) => e.type === "note" && /Savage Attacker/.test(e.text));
const critOf = (ev) => !!ev.find((e) => e.type === "attack")?.crit;
// Seeds whose first swing hits (a natural 1 misses even Armor Class 1) and, unless `crit`, is no Critical Hit (a Champion's 19 or 20).
const seeds = (n, feats, opts) => {
  const out = [];
  for (let seed = 1; out.length < n && seed < 400; seed++) { const s = field(seed, feats, opts), ev = swing(s); if (hitOf(ev) && critOf(ev) === !!opts?.crit) out.push({ seed, s, ev }); }
  assert.equal(out.length, n);
  return out;
};

test("the feat is entered as assist, and a sheet takes it at its background", () => {
  const f = CONTENT.feats["savage-attacker"];
  assert.equal(f.tier, "assist");
  assert.match(f.text, /higher/);
  assert.deepEqual(validate(fighter(SAVAGE)), []);
  const feat = derive(fighter(SAVAGE)).record.feats.find((x) => x.id === "feat-savage-attacker");
  assert.equal(feat.tier, "assist");
});

test("the first weapon hit of a turn rolls the weapon's dice twice, from the seeded dice, and uses the higher roll", () => {
  let firstWon = 0, secondWon = 0;
  for (const { seed, ev } of seeds(24, SAVAGE)) {
    const d = dmg(ev), plain = dmg(swing(field(seed)));              // the same seed with no feat: the same d20, then the first damage roll alone
    assert.equal(kept(d).length, 1, "a longsword's d8, once");
    assert.equal(aside(d).length, 1, "and the d8 rolled again, set aside");
    assert.ok(d.dice.every((x) => x.sides === 8));
    const a = sum(kept(d)), b = sum(aside(d)), first = sum(plain.dice);
    assert.ok(a >= b, `seed ${seed}: kept ${a}, set aside ${b}`);
    assert.ok([a, b].includes(first), "one of the two rolls is the roll a creature without the feat makes");
    assert.equal(d.amount, plain.amount - first + a, "the weapon's flat bonus is added once, to the higher roll");
    assert.equal(faceSum(d.dice) + d.bonus, d.amount, "the faces that count add up to the damage (docs/specs/dice.md)");
    assert.equal(d.rolled, undefined);
    if (a > b) { if (a === first) firstWon++; else secondWon++; }
    const n = noted(ev);
    assert.ok(n, "the log says so");
    assert.equal(n.id, "hero");
    assert.match(n.text, new RegExp(`^Savage Attacker: rolled ${plain.amount} and \\d+, kept ${d.amount}$`), "both totals, the first roll first");
  }
  assert.ok(firstWon > 0 && secondWon > 0, `either roll can be the higher one (first ${firstWon}, second ${secondWon})`);
});

test("a second hit in the same turn rolls once; the next turn has it again", () => {
  let checked = 0;
  for (const { s, ev } of seeds(8, SAVAGE)) {
    assert.equal(aside(dmg(ev)).length, 1);
    assert.equal(s.encounter.flags["savage:hero"], true);
    const again = swing(s);                                          // Extra Attack: the second attack of the same Attack action
    if (!hitOf(again) || critOf(again)) continue;
    assert.equal(dmg(again).dice.length, 1, "one d8");
    assert.equal(aside(dmg(again)).length, 0);
    assert.equal(noted(again), undefined);
    for (let i = 0; i < 20; i++) { ok(apply(s, { type: "endTurn", actor: current(s) }, DM)); if (current(s) === "hero") break; }
    s.entities.hero.hp = s.entities.hero.maxHp;
    assert.equal(s.encounter.flags["savage:hero"], undefined, "a new turn");
    const next = swing(s);
    if (!hitOf(next)) continue;
    assert.equal(aside(dmg(next)).length, critOf(next) ? 2 : 1, "rolled twice again on the next turn's first hit");
    checked++;
  }
  assert.ok(checked >= 4, `${checked} seeds went the whole way`);
});

test("a creature without the feat rolls once and draws the same dice as before", () => {
  for (const { ev } of seeds(8)) {
    assert.equal(dmg(ev).dice.length, 1);
    assert.equal(aside(dmg(ev)).length, 0);
    assert.equal(noted(ev), undefined);
  }
});

test("a Critical Hit rolls the doubled weapon dice twice; a miss does not use the feat up", () => {
  for (const { ev } of seeds(6, SAVAGE, { crit: true })) {
    const d = dmg(ev);
    assert.equal(ev.find((e) => e.type === "attack").crit, true);
    assert.deepEqual([kept(d).length, aside(d).length], [2, 2], "2d8 kept and 2d8 set aside");
    assert.ok(sum(kept(d)) >= sum(aside(d)));
  }
  // A miss, then a hit in the same turn: the hit is the turn's first weapon hit.
  let seen = 0;
  for (let seed = 1; seed < 400 && seen < 2; seed++) {
    const s = field(seed, SAVAGE), ev = swing(s);
    if (hitOf(ev) !== false) continue;
    assert.equal(dmg(ev), undefined);
    assert.equal(s.encounter.flags["savage:hero"], undefined);
    const again = swing(s);
    if (!hitOf(again) || critOf(again)) continue;
    assert.equal(aside(dmg(again)).length, 1);
    seen++;
  }
  assert.ok(seen > 0, "a seed whose first swing missed and second hit");
});

test("an Unarmed Strike is not a weapon: it rolls nothing twice and leaves the feat for the turn's weapon hit", () => {
  let seen = 0;
  for (let seed = 1; seed < 60 && seen < 4; seed++) {
    const s = field(seed, SAVAGE), punch = swing(s, "unarmed-strike");
    if (!hitOf(punch)) continue;
    assert.equal(aside(dmg(punch)).length, 0);
    assert.equal(noted(punch), undefined);
    assert.equal(s.encounter.flags["savage:hero"], undefined);
    const cut = swing(s);
    if (!hitOf(cut) || critOf(cut)) continue;
    assert.equal(aside(dmg(cut)).length, 1);
    seen++;
  }
  assert.ok(seen > 0);
});

test("a hit on a wall's panel is a hit with a weapon too: twice with the feat, once without", () => {
  const strike = (feat) => {
    const s = newGame(5);
    for (const id of Object.keys(s.entities)) if (s.entities[id].side !== "party") delete s.entities[id];
    for (const k of Object.keys(s.map.levels[0].tiles)) s.map.levels[0].tiles[k] = { t: "grass" };
    s.settings.autoEngage = false;
    ok(apply(s, { type: "place", actor: "fighter", to: { q: 3, r: 0 } }, DM));
    s.map.walls.push({ id: "pn", level: "ground", kind: "wall", a: [20, -5], b: [20, 5], hp: 500, maxHp: 500, ac: 1 });
    if (feat) s.entities.fighter.feats.push({ id: "feat-savage-attacker", name: "Savage Attacker" });
    s.rng = 12;
    const ev = ok(apply(s, { type: "hitWall", actor: "fighter", at: { x: 20, y: 1 }, attack: "longsword" }, DM)).events, a = ev.find((e) => e.type === "attack");
    assert.ok(a.hit && !a.crit, "seed 12: a plain hit");
    return { ev, lost: 500 - s.map.walls.find((w) => w.id === "pn").hp };
  };
  const without = strike(false), withFeat = strike(true), n = noted(withFeat.ev);
  assert.equal(noted(without.ev), undefined);
  assert.ok(n, "the note names both rolls");
  const [, first, second, keptTotal] = /rolled (\d+) and (\d+), kept (\d+)/.exec(n.text).map(Number);
  assert.equal(first, without.lost, "the first roll is the roll made without the feat");
  assert.equal(keptTotal, Math.max(first, second));
  assert.equal(withFeat.lost, keptTotal, "the panel takes the higher roll");
});
