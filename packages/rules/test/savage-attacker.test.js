// Savage Attacker (SRD 5.2.1 Origin feat, #1342): once per turn, on a hit with a weapon, the weapon's damage dice are rolled twice
// and the better roll is used. The engine rolls both from the seeded dice, takes the higher, and logs both; a second hit that turn rolls once.
import assert from "node:assert/strict";
import { test } from "node:test";
import { apply, current, makeEntity } from "../src/engine.js";
import { derive } from "../src/derive.js";
import { CONTENT } from "../src/content/index.js";
import { newGame } from "../src/scenario.js";

const DM = { role: "dm", userId: "dm" };
const ok = (r) => { assert.ok(r.ok, r.error); return r; };
const SAVAGE = [{ id: "savage-attacker", at: "background" }];
const sheet = (feats) => ({ name: "Brenna", class: "fighter", level: 5, subclass: "champion", abilities: { str: 16, dex: 14, con: 14, int: 10, wis: 10, cha: 8 },
  skills: ["athletics", "perception"], choices: { "fighting-style": "defense" }, armour: "chain-mail", weapons: ["longsword"], ...(feats ? { feats } : {}) });

// A fighter next to a goblin with Armor Class 1 and many Hit Points, at the start of the fighter's turn, its dice seeded with `seed`.
function fight(feats, seed) {
  const s = newGame(7);
  for (const id of Object.keys(s.entities)) if (id !== "m1") delete s.entities[id];
  for (const t of Object.values(s.map.levels[0].tiles)) t.t = "grass";
  s.settings.autoEngage = false;
  s.entities.hero = makeEntity(derive(sheet(feats)).record, { id: "hero", kind: "pc", side: "party", pos: { q: 0, r: 0, z: 0 } });
  ok(apply(s, { type: "place", actor: "m1", to: { q: 1, r: 0 } }, DM));
  for (const e of Object.values(s.entities)) e.hp = e.maxHp = 500;
  s.entities.m1.ac = 1;
  ok(apply(s, { type: "startEncounter", center: { q: 0, r: 0 }, radius: 8 }, DM));
  for (let i = 0; i < 20 && current(s) !== "hero"; i++) ok(apply(s, { type: "endTurn", actor: current(s) }, DM));
  assert.equal(current(s), "hero");
  s.rng = seed;
  return s;
}
const swing = (s) => ok(apply(s, { type: "attack", actor: "hero", target: "m1", attack: "longsword" }, DM)).events;
const hitOf = (evs) => evs.find((x) => x.type === "attack" && x.actor === "hero");
const dmgOf = (evs) => evs.filter((x) => x.type === "damage" && x.target === "m1").reduce((n, x) => n + x.amount, 0);
const savageNote = (evs) => evs.find((x) => x.type === "note" && /Savage Attacker/.test(x.text));

test("the feat is entered at assist (a hit on a wall is the DM's), and its text says what the engine does", () => {
  const f = CONTENT.feats["savage-attacker"];
  assert.equal(f.tier, "assist");
  assert.match(f.text, /higher/);
  assert.match(f.text, /wall/);
  assert.ok(derive(sheet(SAVAGE)).record.feats.some((x) => x.id === "feat-savage-attacker"));
});

test("Savage Attacker: the first weapon hit of a turn rolls the damage twice and uses the higher; a second hit rolls once", () => {
  const seen = { firstHigher: 0, secondHigher: 0 };
  let checked = 0;
  for (let seed = 1; seed < 80; seed++) {
    const s = fight(SAVAGE, seed);
    const a = swing(s), first = hitOf(a);
    if (!first?.hit) { assert.equal(savageNote(a), undefined, "no hit, no second roll"); continue; }
    const note = savageNote(a);
    assert.ok(note, `seed ${seed}: the log shows both rolls`);
    const [x, y, used] = /(\d+) and (\d+); (\d+) used/.exec(note.text).slice(1).map(Number);
    assert.equal(used, Math.max(x, y));
    assert.equal(dmgOf(a), used, "the higher roll is the damage dealt");
    if (x > y) seen.firstHigher++; if (y > x) seen.secondHigher++;
    // The second attack of the Attack action (Extra Attack): one roll. The same dice as a fighter without the feat, from the same seed.
    const t = fight(undefined, seed);
    swing(t);
    t.rng = s.rng = 1000 + seed;
    const b = swing(s), c = swing(t);
    assert.equal(savageNote(b), undefined, "once a turn");
    const bare = (evs) => evs.map(({ hp, ...x }) => x);       // the goblin's Hit Points differ by the first hit
    assert.deepEqual(bare(b), bare(c), "the second hit rolls exactly as one without the feat");
    checked++;
  }
  assert.ok(checked >= 20, "enough hits were seen");
  assert.ok(seen.firstHigher && seen.secondHigher, "the higher roll is taken whichever came first");
});

test("the use comes back on the fighter's next turn", () => {
  let s;
  for (let seed = 1; ; seed++) { s = fight(SAVAGE, seed); if (hitOf(swing(s)).hit) break; }
  for (let i = 0; i < 20 && (current(s) === "hero" || i === 0); i++) ok(apply(s, { type: "endTurn", actor: current(s) }, DM));
  for (let i = 0; i < 20 && current(s) !== "hero"; i++) ok(apply(s, { type: "endTurn", actor: current(s) }, DM));
  assert.equal(current(s), "hero");
  assert.equal(s.encounter.flags["savage:hero"], undefined, "the flag is cleared when its turn starts");
  let hits = 0;
  for (let seed = 1; seed < 20; seed++) {
    const u = structuredClone(s); u.rng = seed;
    const evs = swing(u);
    if (hitOf(evs).hit) { hits++; assert.ok(savageNote(evs), "a new turn, a new use"); }
  }
  assert.ok(hits > 0);
});

test("a fighter without the feat rolls once on every hit", () => {
  for (let seed = 1; seed < 30; seed++) {
    const s = fight(undefined, seed);
    assert.equal(savageNote(swing(s)), undefined);
  }
});
