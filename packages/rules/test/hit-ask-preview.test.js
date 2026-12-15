// #1819 (1): the smite question is not asked where the hit alone puts a foe the party knows of down, and where it is asked it says what the hit has dealt so far.
// What the hit alone does is found by dealing it on a copy of the game (engine/resolve.js `previewStrike`), with the dice the real run rolls, so the line on the card
// is the damage the weapon then does. A foe the party does not know of is asked as before and told no damage (hitchoices.js `previewable`).
import assert from "node:assert/strict";
import { test } from "node:test";
import { apply, current, makeEntity } from "../src/engine.js";
import { derive } from "../src/derive.js";
import { newGame } from "../src/scenario.js";
import { view, viewPrompt } from "../src/view.js";

const DM = { role: "dm", userId: "dm" }, PAT = { role: "player", userId: "pat" };
const ok = (r) => { assert.ok(r.ok, r.error); return r; };
const KA = { name: "Ka", class: "paladin", level: 5, subclass: "devotion", abilities: { str: 16, dex: 10, con: 14, int: 8, wis: 12, cha: 16 }, skills: ["athletics", "religion"],
  choices: { "fighting-style": "defense" }, armour: "chain-mail", weapons: ["longsword"] };

function ready({ hp = 500, hidden = false, seed = 7 } = {}) {
  const s = newGame(seed);
  for (const id of Object.keys(s.entities)) if (!["rogue", "m1"].includes(id)) delete s.entities[id];
  for (const t of Object.values(s.map.levels[0].tiles)) t.t = "grass";
  s.settings.autoEngage = false;
  s.entities.hero = makeEntity(derive(KA).record, { id: "hero", kind: "pc", side: "party", pos: { q: 0, r: 0, z: 0 }, owner: "pat" });
  ok(apply(s, { type: "place", actor: "rogue", to: { q: -3, r: 0 } }, DM));
  ok(apply(s, { type: "place", actor: "m1", to: { q: 1, r: 0 } }, DM));
  Object.assign(s.entities.m1, { hp, maxHp: Math.max(hp, 500), ac: 1 });
  ok(apply(s, { type: "startEncounter", center: { q: 0, r: 0 }, radius: 8 }, DM));
  for (let i = 0; i < 20 && current(s) !== "hero"; i++) ok(apply(s, { type: "endTurn", actor: current(s) }, DM));
  assert.equal(current(s), "hero");
  if (hidden) s.entities.m1.hidden = true;
  return s;
}
const strike = (s, ctx = PAT) => apply(s, { type: "attack", actor: "hero", target: "m1", attack: "longsword" }, ctx);

test("a hit that alone puts a known foe down asks nothing, and the foe is down in the log", () => {
  const s = ready({ hp: 1 });
  const r = ok(strike(s));
  assert.equal(s.pending, undefined, "nothing was asked");
  assert.ok(r.events.some((e) => e.type === "damage" && e.target === "m1"));
  assert.ok(s.entities.m1.dead);
  assert.equal(s.entities.hero.slots[1], 4, "no slot was spent");
});

test("a hit that leaves the foe up asks, and says what it dealt so far: the damage the weapon then does", () => {
  const s = ready({ hp: 500 });
  ok(strike(s));
  const ask = s.pending.ask;
  assert.equal(ask.trigger, "ownHit");
  assert.ok(ask.total > 0 && typeof ask.dtype === "string", "the question carries the damage so far");
  assert.equal(s.entities.m1.hp, 500, "nothing changed while it waits");
  const q = viewPrompt(s, PAT);
  assert.equal(q.total, ask.total, "the player is sent it");
  assert.equal(q.dtype, ask.dtype);
  const r = ok(apply(s, { type: "react", prompt: s.pending.n, take: null }, PAT));
  const dealt = r.events.filter((e) => e.type === "damage" && e.target === "m1").reduce((n, e) => n + e.amount, 0);
  assert.equal(dealt, ask.total, "the same dice fall");
  assert.equal(s.entities.m1.hp, 500 - dealt);
});

test("the preview changes nothing in the game: the same state, the same dice, with or without it", () => {
  const a = ready({ hp: 500 }), b = ready({ hp: 500 });
  ok(strike(a)); ok(apply(a, { type: "react", prompt: a.pending.n, take: null }, PAT));
  b.entities.hero.hitChoices = { "divine-smite": "never" };
  ok(strike(b));
  assert.equal(a.entities.m1.hp, b.entities.m1.hp, "the weapon rolled the same either way");
  assert.deepEqual(a.rng, b.rng, "and the dice stream stands where it did");
});

test("a foe the party does not know of is asked as before, with no word of the damage, whether or not the hit would put it down", () => {
  for (const hp of [1, 500]) {
    const s = ready({ hp, hidden: true });
    ok(strike(s, DM));          // a player cannot name a creature the party does not know of: the DM plays the strike
    assert.ok(s.pending, `asked (foe with ${hp} Hit Points)`);
    assert.equal(s.pending.ask.total, undefined);
    assert.equal(s.pending.ask.dtype, undefined);
    const q = viewPrompt(s, PAT);
    assert.equal(q.total, undefined);
    assert.ok(!("target" in q), "the player is not told which creature");
  }
});

test("the DM's own view of the question carries the damage so far too", () => {
  const s = ready({ hp: 500 });
  ok(strike(s));
  assert.equal(view(s, DM).pending.ask.total, s.pending.ask.total);
});
