// The smite card's "so far" (#2102, 3; dress rehearsal 2026-12-24, minor 3). Ka'Grul's card said "12 bludgeoning"; 7 bludgeoning landed, then the smite's radiant and 3 radiant more. The
// preview (engine/resolve.js `previewStrike`, hitchoices.js `strikeAlone`) summed every part of the hit under the weapon's type, and the extra die (Divine Favor's, rolled with the damage) falls
// after the smite's dice in the strike, so its number in the preview is not the one rolled. The question now carries the weapon's own damage (`total`, `dtype`: rolled first, the same number the
// strike deals) and each other part by its dice and type (`more`), not by a number.
import assert from "node:assert/strict";
import { test } from "node:test";
import { apply, current, makeEntity } from "../src/engine.js";
import { derive } from "../src/derive.js";
import { newGame } from "../src/scenario.js";
import { viewPrompt } from "../src/view.js";

const DM = { role: "dm", userId: "dm" }, PAT = { role: "player", userId: "pat" };
const ok = (r) => { assert.ok(r.ok, r.error); return r; };
const KA = { name: "Ka", class: "paladin", level: 5, subclass: "devotion", abilities: { str: 16, dex: 10, con: 14, int: 8, wis: 12, cha: 16 }, skills: ["athletics", "religion"],
  choices: { "fighting-style": "defense" }, armour: "chain-mail", weapons: ["longsword"] };

// Ka on its turn beside a sturdy foe, with Divine Favor cast; its Bonus Action is given back so the smite can still be cast after the hit.
function ready(seed) {
  const s = newGame(seed);
  for (const id of Object.keys(s.entities)) if (!["rogue", "m1"].includes(id)) delete s.entities[id];
  for (const t of Object.values(s.map.levels[0].tiles)) t.t = "grass";
  s.settings.autoEngage = false;
  s.entities.hero = makeEntity(derive(KA).record, { id: "hero", kind: "pc", side: "party", pos: { q: 0, r: 0, z: 0 }, owner: "pat" });
  ok(apply(s, { type: "place", actor: "rogue", to: { q: -3, r: 0 } }, DM));
  ok(apply(s, { type: "place", actor: "m1", to: { q: 1, r: 0 } }, DM));
  Object.assign(s.entities.m1, { hp: 500, maxHp: 500, ac: 1 });
  ok(apply(s, { type: "startEncounter", center: { q: 0, r: 0 }, radius: 8 }, DM));
  for (let i = 0; i < 20 && current(s) !== "hero"; i++) ok(apply(s, { type: "endTurn", actor: current(s) }, DM));
  if (!s.entities.hero.spells.includes("divine-favor")) s.entities.hero.spells.push("divine-favor");
  ok(apply(s, { type: "cast", actor: "hero", spell: "divine-favor" }, PAT));
  s.encounter.budget.bonus = 1;        // the test is of the card, not of the Bonus Action: the smite may still be cast
  return s;
}

for (const seed of [1, 2, 3, 5]) {
  test(`the card gives the weapon's own damage, the number the strike deals, and Divine Favor's die by its dice and type (seed ${seed})`, () => {
    const s = ready(seed);
    ok(apply(s, { type: "attack", actor: "hero", target: "m1", attack: "longsword" }, PAT));
    const ask = s.pending.ask;
    assert.equal(ask.dtype, "slashing");
    assert.equal(ask.more.length, 1, "one more part: Divine Favor's");
    assert.match(ask.more[0].dice, /^\d+d4$/);
    assert.equal(ask.more[0].dtype, "radiant");
    const q = viewPrompt(s, PAT);
    assert.deepEqual([q.total, q.dtype, q.more], [ask.total, ask.dtype, ask.more], "the player is sent the same");
    const smite = (s.pending.options ?? s.pending.ask.options).find((o) => o.reaction?.startsWith("divine-smite"));
    const r = ok(apply(s, { type: "react", prompt: s.pending.n, take: smite.reaction, ...(smite.slots ? { slot: smite.slots[0] } : {}) }, PAT));
    const dmg = r.events.filter((e) => e.type === "damage" && e.target === "m1");
    assert.equal(dmg[0].dtype, "slashing");
    assert.equal(dmg[0].amount, ask.total, "the weapon's damage on the card is what the strike dealt");
    assert.ok(dmg.some((e) => e.from === "Divine Smite" && e.dtype === "radiant"), "then the smite");
  });
}

// Review of #2102 (3): against a foe immune to the weapon's type, the weapon deals 0, and the extra die is not told as the weapon's.
test("a foe immune to the weapon: the card says the weapon deals 0 of its type, and the extra die by its dice", () => {
  const s = ready(2);
  s.entities.m1.immune = ["slashing"];
  ok(apply(s, { type: "attack", actor: "hero", target: "m1", attack: "longsword" }, PAT));
  const ask = s.pending.ask;
  assert.equal(ask.total, 0, "no slashing gets through");
  assert.equal(ask.dtype, "slashing", "the weapon's own type");
  assert.deepEqual(ask.more.map((m) => m.dtype), ["radiant"], "Divine Favor's die, by its dice and type");
  assert.equal(viewPrompt(s, PAT).total, 0, "the player is sent the 0");
});
